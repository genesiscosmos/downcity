/**
 * StepInput：为每个 Step 准备发给模型的输入。
 *
 * 关键点（中文）
 * - 每个 Turn 从当前配置捕获基础 system，同轮 Step 复用内存基线。
 * - 必要更正在下一步请求前替换同源块；Composer 动态上下文独立组装，system 不持久化。
 * - 只产出输入，不发请求、不判断是否继续；请求与循环归 `SessionExecutor`。
 * - 不拥有 Message、Turn 或 Store 生命周期。
 */

import { SessionRecoveryInvalidation } from "../runner/SessionRecoveryInvalidation.js";
import { effective_context_window, read_model_context_window } from "@downcity/type";
import { model_input_digest } from "../runner/SessionModelInput.js";
import { build_model_step_call } from "@/model/ModelStepCall.js";
import type { JsonValue, ModelClient, AgentTool as Tool, SessionHookContextBlock, SessionTurnContextHookValue, ToolCallContext, WorkspaceRuntime } from "@downcity/type";
import { compose_prompt_block_tools, prompt_block_context_fragments, read_turn_prompt_blocks, set_turn_prompt_blocks } from "./PromptBlocks.js";
import type { BoundAgentTool, ToolCallSite } from "@/types/tool/BoundAgentTool.js";
import { create_lookup_tool } from "@/model/results/LookupTool.js";
import { lookup_result } from "@/model/results/ResultReader.js";
import type { AgentSessionSystemBlock, AgentSessionSystemSnapshot } from "@/types/agent/SessionTypes.js";
import type { SessionComposeIdentity, SessionComposeInput, SessionStepInput } from "@/types/session/SessionComposer.js";
import type { SessionStepExecutionInput } from "@/types/session/SessionExecution.js";
import type { StepInputOptions, TurnSystemBaseline } from "@/types/session/StepInput.js";
import type { SessionTurnContext } from "@/types/turn/SessionTurnContext.js";
import type { SessionDerivedStore } from "@/types/store/SessionStorage.js";
import { is_action_result, validate_session_view_content, SESSION_HOOK_POINTS, session_call_context, read_session_call_context } from "@downcity/type";
import { max_request_media_bytes } from "@downcity/type/workspace";
import { measure_request } from "@/session/runner/RequestBudget.js";
import { run_guard_point, run_pipeline_point } from "@/session/input/SessionHookRunner.js";
import { normalize_block_system_fragments, resolve_session_block_system_fragments } from "@/session/input/SessionSystem.js";
import { ContextCooldown } from "./composer/ContextPlan.js";
import type { ContextRequestSnapshot } from "@/types/session/ContextCompaction.js";
import { build_composer_system_blocks, to_system_messages } from "./composer/ComposerAssembly.js";
import { resolve_model_client } from "@/model/DeferredModelClient.js";

/** 当前 Session 的每步模型输入装配者。 */
export class StepInput {
  /** 当前 Session 的瞬时文件观察状态；随输入组件释放，恢复时为空。 */
  private readonly observed_file_versions = new Map<string, string>();
  private readonly options: StepInputOptions;
  /** 复用本步已捕获的工具和动态状态；候选测量不再次执行 Block Hook。 */
  private readonly cooldown = new ContextCooldown();
  private readonly request_snapshots = new WeakMap<SessionTurnContext, ContextRequestSnapshot>();
  /** 基线随 Turn 释放；Session 恢复重新生成，请求重试从原输入副本恢复。 */
  private readonly turn_systems = new WeakMap<SessionTurnContext, Promise<TurnSystemBaseline>>();
  /** 当前目录对应的环境变量快照；由目录实例提供。 */
  private readonly workspace_env_by_id = new Map<string, Record<string, string>>();
  /** 当前目录变化时取消的旧订阅。 */
  private workspace_env_unsubscribe?: () => void;
  /** 当前 Session 的一次性初始化任务。 */
  private initialize_promise: Promise<void> | null = null;

  constructor(options: StepInputOptions) {
    this.options = options;
  }

  /** 初始化派生 schema；system 始终从当前配置生成。 */
  async initialize(): Promise<void> {
    if (!this.initialize_promise) {
      this.initialize_promise = (async () => {
        await this.options.store.initialize();
        await this.options.composer.initialize({ derived: this.derived_store() });
      })();
    }
    const initialize_promise = this.initialize_promise;
    try {
      await initialize_promise;
    } catch (error) {
      if (this.initialize_promise === initialize_promise) {
        this.initialize_promise = null;
      }
      throw error;
    }
  }

  /**
   * 为下一个 Provider Step 组装唯一一份输入。
   *
   * 关键点（中文）
   * - 调用方必须先提交 Session 统一输入队列，再调用本方法。
   * - Turn 首次调用捕获当前基础 system；后续 Step 复用并先提交必要更正。
   */
  async build(
    turn_context: SessionTurnContext,
    advance_count: number,
  ): Promise<SessionStepExecutionInput> {
    await this.assert_model(turn_context.model, turn_context);
    const baseline = await this.read_turn_system(turn_context);
    let compose_input = await this.gather(turn_context.model, turn_context, advance_count, "step", baseline);
    // 必要更正直接替换基线，不随预算推迟，也不在低权限参考区重复注入完整 Profile。
    this.apply_context_updates(baseline, compose_input.state.block_context_fragments);
    compose_input = { ...compose_input, state: { ...compose_input.state,
      block_context_fragments: compose_input.state.block_context_fragments.filter(block => !block.checkpoint_block),
    } };
    const model = compose_input.state.model;
    if (!model) throw new Error("requires a configured model.");
    turn_context.step.commit({
      workspace_env: compose_input.state.env,
      agent_systems: compose_input.state.systems,
    });
    const composed = await this.options.composer.compose(compose_input);
    const frozen = this.apply_turn_system(composed, baseline.blocks);
    // 内置 lookup 也占用输入窗口。预检、实际发送与重试共用同一份工具定义。
    const tools = frozen.tools;
    if (Object.hasOwn(tools, "lookup")) throw new Error("Tool name is reserved by the result reader: lookup");
    const lookup = create_lookup_tool((input) => lookup_result(input, this.options.store, this.options.read_result_session));
    const request: SessionStepExecutionInput = {
      model,
      system: frozen.system,
      context_diagnostics: frozen.context_diagnostics,
      messages: frozen.messages,
      tools: { ...tools, lookup } as unknown as Record<string, BoundAgentTool>,
      ...(compose_input.state.model_context_window !== undefined
        ? { context_window: compose_input.state.model_context_window }
        : {}),
    };
    this.request_snapshots.set(turn_context, {
      cooldown: this.cooldown,
      base: { model, system: to_system_messages(baseline.blocks), tools: request.tools, context_window: request.context_window },
      fragments: compose_input.state.block_context_fragments,
      attachment_root: compose_input.attachment_root,
    });
    const configured_model = turn_context.model;
    const configured_window = turn_context.context_window;
    const configured_tools = Object.entries(this.options.get_tools()).map(([name, tool]) => ({ name, execute: tool.execute, is_available: tool.is_available }));
    const config_digest = () => model_input_digest({
      model_id: this.options.get_model ? this.options.get_model()?.id : configured_model?.id, timezone: this.options.get_timezone(),
      workspace: this.options.get_workspace_path(), env: this.read_workspace_env(), instruction: this.instruction_blocks(),
      tools: build_model_step_call([], [], this.options.get_tools() as Record<string, BoundAgentTool>).tools,
    });
    const original_config = config_digest();
    request.validate_retry = async () => {
      if (blocks.some(block => block.abort_signal?.aborted)) throw new SessionRecoveryInvalidation("released", "Original Block execution is unavailable");
      const current_tools = this.options.get_tools();
      if (this.options.get_model && this.options.get_model() !== configured_model
        || this.options.get_context_window?.() !== configured_window
        || configured_tools.some(tool => current_tools[tool.name]?.execute !== tool.execute
        || current_tools[tool.name]?.is_available !== tool.is_available)
        || config_digest() !== original_config) {
        throw new SessionRecoveryInvalidation("configuration_changed", "Model or tool configuration changed; start a new request");
      }
    };
    let budget = measure_request(request);
    // 仅在超预算时单独测量必要上下文。剩余空间优先装入最新原话，再复核完整请求。
    if (frozen.fit_history && budget.input_budget !== null && budget.estimated_input_tokens > budget.input_budget) {
      request.messages = frozen.fit_history(0);
      const available = budget.input_budget;
      budget = measure_request(request);
      if (budget.estimated_input_tokens < available) {
        const messages = frozen.fit_history(available - budget.estimated_input_tokens);
        const fitted = measure_request({ ...request, messages });
        if (fitted.estimated_input_tokens <= available) {
          request.messages = messages;
          budget = fitted;
        }
      }
    }
    // 留出后续工具结果与引用协议开销；拒绝不能容纳的显式读取，避免成功回执后才超限。
    const media_tokens = Math.max(0, (budget.input_budget ?? 0) - budget.estimated_input_tokens - 8192);
    // 只捕获未绑定工具及值快照；失败描述不能保留原 Turn 的闭包。
    const blocks = read_turn_prompt_blocks(turn_context);
    const retry_baseline = structuredClone(baseline);
    const step_state = structuredClone({ workspace_env: compose_input.state.env, agent_systems: compose_input.state.systems });
    const retry_context_fragments = structuredClone(turn_context.step.block_context_fragments);
    const user_messages = structuredClone(turn_context.input.user_messages());
    const bind_tools = (context: SessionTurnContext) => ({ ...this.bind_turn_context_to_tools(tools, context, media_tokens), lookup });
    const rebind_retry = async (context: SessionTurnContext): Promise<SessionStepExecutionInput> => {
      if (context.model !== configured_model || context.context_window !== configured_window) throw new Error("Session model changed; start a new request");
      this.turn_systems.set(context, Promise.resolve(structuredClone(retry_baseline)));
      if (blocks.length) set_turn_prompt_blocks(context, blocks);
      context.step.commit(structuredClone(step_state));
      await context.step.resolve_block_context_fragments(async () => structuredClone(retry_context_fragments));
      for (const message of user_messages) context.input.observe_user_message(message);
      return { ...request, rebind_retry, tools: bind_tools(context), resolve_iui: this.bind_iui(context) };
    };
    return { ...request, rebind_retry, tools: bind_tools(turn_context), resolve_iui: this.bind_iui(turn_context) };
  }

  /** 手动压缩没有已装配的普通请求时，按当前配置预览基础输入。 */
  async request_snapshot(model: ModelClient, turn?: SessionTurnContext): Promise<ContextRequestSnapshot> {
    const existing = turn && this.request_snapshots.get(turn);
    if (existing) return existing;
    const input = await this.gather(model, turn, 0, "system");
    const system = to_system_messages(await build_composer_system_blocks(input));
    const lookup = create_lookup_tool(args => lookup_result(args, this.options.store, this.options.read_result_session));
    const tools = { ...input.state.tools, lookup } as unknown as Record<string, BoundAgentTool>;
    return {
      cooldown: this.cooldown,
      base: { model, system, tools, context_window: input.state.model_context_window },
      fragments: input.state.block_context_fragments,
      attachment_root: input.attachment_root,
    };
  }

  /** 在使用已捕获的模型前校验执行授权；守卫只能拒绝，不能选择或替换模型。 */
  async assert_model(model: ModelClient | undefined, turn?: SessionTurnContext): Promise<void> {
    const actual = await resolve_model_client(model);
    const workspace_env = Object.freeze({ ...this.read_workspace_env() });
    await run_guard_point({
      hooks: this.options.get_hooks(), point_name: SESSION_HOOK_POINTS.model_execution,
      value: { model_id: actual?.id ?? null, model_reference: actual?.model_reference ? { ...actual.model_reference } : null, binding_id: actual?.binding_id ?? null },
      context: turn ? this.create_tool_call_context(turn, { tool_call_id: "", messages: [] }) : this.create_session_call_context(workspace_env),
    });
  }

  /** 预览当前配置生成的 system 和 Composer 动态上下文，不改变活动 Turn 基线。 */
  async read_system(model?: ModelClient): Promise<AgentSessionSystemSnapshot> {
    await this.initialize();
    const composed = await this.options.composer.compose(
      await this.gather(model, undefined, 0),
    );
    return {
      session_id: this.options.session_id,
      session: {
        id: this.options.session_id,
        project_root: this.options.get_workspace_path(),
        created_at: new Date(this.options.get_created_at()).toISOString(),
        timezone: this.options.get_timezone(),
      },
      blocks: [...resolve_composed_system_blocks(composed), ...(composed.context_system_blocks ?? []).map(block => ({ ...block }))],
    };
  }

  /** 返回当前 Agent 配置的 instruction blocks 副本。 */
  instruction_blocks(): AgentSessionSystemBlock[] {
    return this.options.get_instruction_system_blocks().map((block) => ({ ...block }));
  }

  /**
   * 读取当前目录的环境变量。
   *
   * 关键点（中文）
   * - 目录是可变会话配置，环境订阅也随之切换：首次遇到某个目录时建立订阅，
   *   后续读取直接取其快照，不再重建。
   * - 没有目录时返回空对象。
   */
  private read_workspace_env(): Record<string, string> {
    const workspace = this.options.get_workspace?.();
    if (!workspace) {
      this.workspace_env_unsubscribe?.();
      this.workspace_env_unsubscribe = undefined;
      return {};
    }
    const cached = this.workspace_env_by_id.get(workspace.id);
    if (cached) return cached;
    // 同一 Session 只保留当前目录的订阅，避免旧目录继续推送。
    this.workspace_env_unsubscribe?.();
    this.workspace_env_by_id.set(workspace.id, { ...workspace.get_env() });
    this.workspace_env_unsubscribe = workspace.subscribe_env(() => {
      this.workspace_env_by_id.set(workspace.id, { ...workspace.get_env() });
    });
    return this.workspace_env_by_id.get(workspace.id) as Record<string, string>;
  }

  /** 创建 Composer 共用的稳定 Session 身份快照。 */
  identity(): SessionComposeIdentity {
    return {
      ...session_call_context(read_session_call_context(this.options)),
      agent_id: this.options.agent_id,
      session_id: this.options.session_id,
      project_root: this.options.get_workspace_path(),
      created_at: this.options.get_created_at(),
      timezone: this.options.get_timezone(),
    };
  }

  /** 采集当前 Step 的宿主事实，交给 Composer 组装。 */
  private async gather(
    selected_model: ModelClient | undefined,
    turn_context: SessionTurnContext | undefined,
    advance_count: number,
    purpose: SessionComposeInput["purpose"] = "step",
    baseline?: TurnSystemBaseline,
  ): Promise<SessionComposeInput> {
    const instruction_system_blocks = baseline
      ? baseline.instruction_blocks.map(block => ({ ...block }))
      : this.instruction_blocks();
    const workspace_env = Object.freeze({ ...this.read_workspace_env() });
    // Block system 参与 Compose，必须先看到当前检查点已确定的 env 与 instruction。
    turn_context?.step.commit({
      workspace_env,
      agent_systems: instruction_system_blocks.map((block) => block.content),
    });
    const call_context = turn_context
      ? this.create_tool_call_context(turn_context, {
          tool_call_id: "",
          messages: [],
        })
      : this.create_session_call_context(workspace_env);
    const hooks = this.options.get_hooks();
    const resolved_block_system_fragments = baseline
      ? []
      : await resolve_session_block_system_fragments({
          session_id: this.options.session_id,
          ...(turn_context?.session.turn_id
            ? { turn_id: turn_context.session.turn_id }
            : {}),
          hooks,
          context: call_context,
          on_error: async (error) => await this.log_block_hook_warning(
            SESSION_HOOK_POINTS.system_context,
            error,
            turn_context?.session.turn_id,
          ),
        });
    const block_context_fragments = turn_context && purpose === "step"
      ? await turn_context.step.resolve_block_context_fragments(async () => {
          const value: SessionTurnContextHookValue = {
            system_blocks: Object.freeze((baseline?.blocks ?? []).map((block) => Object.freeze({ ...block }))),
            session_id: this.options.session_id,
            turn_id: turn_context.session.turn_id,
            user_messages: turn_context.input.user_messages().map((message) => ({
                message_id: message.message_id,
                text: message.parts
                  .filter((part) => part.type === "text")
                  .map((part) => part.text)
                  .join("\n"),
              })),
            blocks: [],
          };
          try {
            const output = await run_pipeline_point({
              hooks,
              point_name: SESSION_HOOK_POINTS.turn_context,
              value: value as unknown as JsonValue,
              context: call_context,
            });
            return normalize_block_context_fragments(
              (output as unknown as SessionTurnContextHookValue)?.blocks,
            );
          } catch (error) {
            if (error && typeof error === "object" && "code" in error && error.code === "SESSION_CONTEXT_REQUIRED") throw error;
            await this.log_block_hook_warning(
              SESSION_HOOK_POINTS.turn_context,
              error,
              turn_context.session.turn_id,
            );
            return [];
          }
        })
      : [];
    const tools = { ...this.options.get_tools() };
    if (turn_context) {
      for (const [name, tool] of Object.entries(compose_prompt_block_tools(turn_context))) {
        if (Object.hasOwn(tools, name)) throw new Error(`Prompt Block name conflicts with existing tool: ${name}`);
        tools[name] = tool;
      }
    }
    // 先按真实 Session 身份收窄工具面，Composer 与模型只看到本次允许的能力。
    for (const [name, tool] of Object.entries(tools)) {
      if (tool.is_available && !await tool.is_available(call_context)) delete tools[name];
    }
    // 执行时先恢复完整客户端，预算与 Composer 不能使用只有 ID 的占位模型。
    const model = turn_context ? await resolve_model_client(selected_model) : selected_model;
    return {
      session: this.identity(),
      attachment_root: this.options.store.attachments.root_path,
      state: {
        model,
        model_context_window: effective_context_window(read_model_context_window(model), turn_context ? turn_context.context_window : this.options.get_context_window?.()),
        env: workspace_env,
        systems: Object.freeze(
          instruction_system_blocks.map((block) => block.content),
        ),
        tools: Object.freeze(tools),
        instruction_system_blocks,
        block_system_fragments: resolved_block_system_fragments,
        block_context_fragments: [
          ...block_context_fragments,
          ...(turn_context ? prompt_block_context_fragments(turn_context) : []),
        ],      },
      purpose,
      read_history: async from_sequence => await this.options.store.list_messages(from_sequence),
      derived: this.derived_store(),
      turn: {
        ...(turn_context ? { turn_id: turn_context.session.turn_id } : {}),
        advance_count,
      },
    };
  }

  /** 返回当前 Composer 命名空间的派生存储视图。 */
  private derived_store(): SessionDerivedStore {
    return this.options.store.derived_store(this.options.composer.name);
  }

  /** 首个 Step 捕获当前 Turn 的确定基线；初始化失败允许后续重新读取。 */
  private async read_turn_system(turn: SessionTurnContext): Promise<TurnSystemBaseline> {
    await this.initialize();
    let pending = this.turn_systems.get(turn);
    if (!pending) {
      pending = (async () => {
        const input = await this.gather(turn.model, turn, 0, "system");
        const composed = await this.options.composer.compose(input);
        return { instruction_blocks: [...input.state.instruction_system_blocks], blocks: resolve_composed_system_blocks(composed) };
      })();
      this.turn_systems.set(turn, pending);
    }
    try { return await pending; }
    catch (error) { this.turn_systems.delete(turn); throw error; }
  }

  /** 请求前完整替换必要同源块；更正仅更新当前 Turn 的内存基线。 */
  private apply_context_updates(baseline: TurnSystemBaseline, updates: readonly SessionHookContextBlock[]): void {
    const replacements = new Map<string, AgentSessionSystemBlock>();
    for (const update of updates) {
      const block = update.checkpoint_block;
      if (!block) continue;
      if (block.source !== "block" || !block.name.startsWith(`${update.source_block}/`)) throw new Error("Invalid required context checkpoint ownership");
      if (replacements.has(block.name)) throw new Error("Duplicate context checkpoint replacement");
      replacements.set(block.name, block);
    }
    const next = baseline.blocks.map(block => {
      const replacement = replacements.get(block.name);
      if (!replacement) return block;
      replacements.delete(block.name);
      return { ...replacement, position: block.position };
    });
    // 缺失块允许在其声明的位置建立，不依赖任何已持久化的旧 system。
    for (const block of replacements.values()) {
      const index = block.position === "after_instruction"
        ? next.reduce((last, item, offset) => item.source === "instruction" ? offset : last, -1) + 1
        : next.findIndex(item => item.source === "session");
      next.splice(index < 0 ? next.length : index, 0, { ...block });
    }
    baseline.blocks = next;
  }

  /** 当前 Turn 的基础 system 加本次 Composer 的动态上下文。 */
  private apply_turn_system(input: SessionStepInput, blocks: readonly AgentSessionSystemBlock[]): SessionStepInput {
    const system_blocks = [...blocks, ...(input.context_system_blocks ?? [])].map(block => ({ ...block }));
    return { ...input, system: to_system_messages(system_blocks), system_blocks };
  }

  /** 只对提供原生界面的会话切分正文。手动重试重新绑定所在 Turn 的工作区和取消信号。 */
  private bind_iui(turn: SessionTurnContext): SessionStepExecutionInput["resolve_iui"] {
    const hooks = this.options.get_hooks();
    const point_name = SESSION_HOOK_POINTS.iui_view;
    if (!hooks.pipeline[point_name]?.length) return;
    return async markdown => {
      const result: unknown = await run_pipeline_point<JsonValue>({
        hooks, point_name, value: markdown,
        context: this.create_tool_call_context(turn, { tool_call_id: "", messages: [] }),
        on_error: (name, error) => this.log_block_hook_warning(name, error, turn.session.turn_id),
      });
      if (typeof result === "string") return;
      try { validate_session_view_content(result); } catch { return; }
      if (result.block_id !== "ui" || result.schema_version !== 2) return;
      const { data, fallback_text } = result;
      if (!data || typeof data !== "object" || Array.isArray(data) || data.markdown !== markdown || data.format !== "iui") return;
      return { type: "view", block_id: "ui", schema_version: 2, data, fallback_text };
    };
  }

  /** Block 上下文 Hook 失败只降级当前扩展内容。 */
  private async log_block_hook_warning(
    point_name: string,
    error: unknown,
    turn_id?: string,
  ): Promise<void> {
    try {
      await this.options.logger.log("warn", "[agent] session block hook failed", {
        session_id: this.options.session_id,
        ...(turn_id ? { turn_id } : {}),
        point_name,
        error: error instanceof Error ? error.message : String(error),
      });
    } catch {
      // Block 已经降级，日志失败不能反向阻断 Session。
    }
  }

  /**
   * 把工具包装为已绑定调用环境的工具。
   *
   * 关键点（中文）
   * - 包装层是上下文注入的唯一位置：捕获 Session 级信息，并在每次调用时
   *   合并模型 Step 提供的调用身份与消息快照。
   * - 每个 step 使用独立包装，不会在并行 Session 间共享可变指针。
   */
  private bind_turn_context_to_tools(
    tools: Record<string, Tool>,
    turn_context: SessionTurnContext,
    media_tokens: number,
  ): Record<string, BoundAgentTool> {
    const wrapped: Record<string, BoundAgentTool> = {};
    // 每个 Step 独立预留；并发工具不能分别通过总量校验后一起突破上限。
    let reserved_media_bytes = 0;
    let reserved_media_tokens = 0;
    const reserve_media = (bytes: number, existing_bytes: number, estimated_tokens: number): boolean => {
      if (!Number.isSafeInteger(bytes) || bytes < 0 || !Number.isSafeInteger(existing_bytes) || existing_bytes < 0
        || !Number.isSafeInteger(estimated_tokens) || estimated_tokens <= 0
        || existing_bytes + reserved_media_bytes + bytes > max_request_media_bytes
        || reserved_media_tokens + estimated_tokens > media_tokens) return false;
      reserved_media_bytes += bytes;
      reserved_media_tokens += estimated_tokens;
      return true;
    };
    for (const [name, tool] of Object.entries(tools)) {
      const original_execute = tool.execute;
      if (typeof original_execute !== "function") {
        wrapped[name] = tool as unknown as BoundAgentTool;
        continue;
      }
      wrapped[name] = {
        ...tool,
        prepare_input: async (input, site) => {
          await turn_context.output.assistant?.prepare_tool_input({
            tool_call_id: site.tool_call_id,
            tool_name: name,
            input,
          });
          return {
            public_input: input,
            execution_input: turn_context.interactions
              ? turn_context.interactions.resolve_secret_references(input)
              : input,
          };
        },
        redact_output: (value) => turn_context.interactions
          ? turn_context.interactions.redact_secret_values(value)
          : value,
        execute: async (args: unknown, site: ToolCallSite) => {
          const tool_call_id = String(site.tool_call_id || "").trim();
          if (!tool_call_id) {
            throw new Error(`Tool execution requires toolCallId: ${name}`);
          }
          const context = Object.freeze({ ...this.create_tool_call_context(turn_context, {
            tool_call_id,
            abort_signal: site.abort_signal || turn_context.lifecycle.abort_signal,
            messages: site.messages,
          }), reserve_media });
          let output: unknown;
          try {
            output = await original_execute(args, context);
          } catch (error) {
            if (!turn_context.interactions) throw error;
            const safe_error = turn_context.interactions.redact_secret_values(error);
            throw new Error(
              safe_error && typeof safe_error === "object" && "message" in safe_error
                ? String(safe_error.message)
                : String(safe_error),
            );
          }
          const safe_output = turn_context.interactions
            ? turn_context.interactions.redact_secret_values(output)
            : output;
          if (!is_action_result(safe_output)) return safe_output;
          if (Array.isArray(safe_output.effects)) {
            turn_context.effects.append(safe_output.effects);
          }
          for (const message of safe_output.messages) {
            if (message.role === "agent") {
              if (context.abort_signal?.aborted) throw context.abort_signal.reason ?? new Error("Tool execution stopped");
              const published_parts = turn_context.output.assistant
                ? await turn_context.output.assistant.append_result_parts(message.parts, tool_call_id)
                : undefined;
              turn_context.output.enqueue_assistant_parts(message.parts, { source_tool_call_id: tool_call_id, published_parts });
              continue;
            }
            await turn_context.input.append_input({
              kind: "tool_media", source: { tool_call_id, turn_id: turn_context.session.turn_id }, content: message.parts,
            });
          }
          return safe_output.output;
        },
      };
    }
    return wrapped;
  }

  /** 构造不属任何 Turn 的调用环境；用于 system 查询。 */
  private create_session_call_context(
    workspace_env: Readonly<Record<string, string>>,
  ): ToolCallContext {
    const workspace = this.resolve_active_workspace();
    return Object.freeze({
      agent_id: this.options.agent_id,
      agent_name: this.options.get_agent_name(),
      agent_role: this.options.get_agent_role?.(),
      agent_description: this.options.get_agent_description(),
      agent_instructions: Object.freeze(
        this.instruction_blocks().map((block) => block.content),
      ),
      session_id: this.options.session_id,
      ...session_call_context(read_session_call_context(this.options)),
      ...(workspace ? { workspace } : {}),
      messages: Object.freeze([]),
      workspace_env,
    });
  }

  /** 构造一次工具调用获得的值快照。 */
  private create_tool_call_context(
    turn_context: SessionTurnContext,
    site: ToolCallSite,
  ): ToolCallContext {
    const workspace_env = turn_context.step.workspace_env;
    const agent_systems = turn_context.step.agent_systems;
    const workspace = this.resolve_active_workspace();
    return Object.freeze({
      agent_id: this.options.agent_id,
      agent_name: this.options.get_agent_name(),
      agent_role: this.options.get_agent_role?.(),
      agent_description: this.options.get_agent_description(),
      agent_instructions: Object.freeze([...(agent_systems ?? [])]),
      session_id: this.options.session_id,
      ...session_call_context(read_session_call_context(this.options)),
      ...(workspace ? { workspace } : {}),
      observed_file_versions: this.observed_file_versions,
      read_attachment: async (input: import("@downcity/type/workspace").ReadFileToolInput) => {
        site.abort_signal?.throwIfAborted();
        const attachments = this.options.store.attachments;
        if (!attachments.owns_local_file(input.file_path)) return null;
        if (!await this.options.store.has_attachment(input.file_path)) {
          return { success: false as const, error_code: "sandbox_denied" as const, message: "Attachment is not registered in this Session" };
        }
        return await attachments.read_file(input, site.abort_signal);
      },
      turn_id: turn_context.session.turn_id,
      execution_id: turn_context.session.execution_id,
      abort_signal: site.abort_signal,
      tool_call_id: site.tool_call_id,
      messages: site.messages,
      interactions: turn_context.interactions,
      ...(workspace_env ? { workspace_env } : {}),
    });
  }

  /** 解析当前生效的 Workspace 实例。 */
  private resolve_active_workspace(): WorkspaceRuntime | undefined {
    return this.options.get_workspace?.();
  }
}

/** 把 Turn pipeline 输出限制为低权限动态参考内容块。 */
function normalize_block_context_fragments(input: unknown): SessionHookContextBlock[] {
  if (!Array.isArray(input)) return [];
  return input.flatMap((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const record = item as Record<string, unknown>;
    const source_block = String(record.source_block || "").trim();
    const name = String(record.name || "").trim();
    const content = String(record.content || "").trim();
    if (
      !source_block ||
      !name ||
      !content ||
      record.trust_level !== "reference"
    ) return [];
    const citations = Array.isArray(record.citations)
      ? record.citations
          .map((citation) => String(citation || "").trim())
          .filter(Boolean)
      : [];
    const version = String(record.version || "").trim();
    const checkpoint_block = normalize_block_system_fragments([record.checkpoint_block])[0];
    return [{
      source_block,
      name,
      content,
      trust_level: "reference" as const,
      ...(citations.length > 0 ? { citations } : {}),
      ...(version ? { version } : {}),
      ...(checkpoint_block ? { checkpoint_block } : {}),
    }];
  });
}

/** 把自定义 Composer 的 system content 转为可展示文本。 */
function stringify_system_content(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (content === null || content === undefined) return "";
  try {
    return JSON.stringify(content);
  } catch {
    return String(content || "").trim();
  }
}

/** 以实际模型输入为准，保留仍与其一致的 system block 来源信息。 */
function resolve_composed_system_blocks(
  composed: SessionStepInput,
): AgentSessionSystemBlock[] {
  const declared_blocks = composed.system_blocks || [];
  return composed.system.flatMap((message, index) => {
    const content = stringify_system_content(message.content);
    if (!content) return [];
    const declared = declared_blocks[index];
    if (declared && declared.content.trim() === content) {
      return [{ ...declared, content }];
    }
    return [{
      source: "session" as const,
      name: `custom_system:${index + 1}`,
      content,
    }];
  });
}
