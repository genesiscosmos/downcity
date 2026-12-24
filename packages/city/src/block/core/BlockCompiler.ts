/** City 编译声明式 Block 为模型工具与 Session 检查点；不改变模块实例或资源归属。 */
import {
  define_agent_tool,
  type ActionResult,
  type AgentTool,
  type EffectHook,
  type GuardHook,
  type JsonObject,
  type JsonValue,
  type PipelineHook,
  type SessionSystemBlock,
  type ToolCallContext,
  type ToolHookSet,
} from "@downcity/type";
import { action_schema } from "../ActionSchema.js";
import { z } from "zod";
import { SESSION_HOOK_POINTS } from "@downcity/type";
import type { BlockRuntimeRecord } from "../types/BlockRuntimeRecord.js";
import type { BlockRuntimeHost } from "../types/BlockCallSite.js";
import type {
  BlockActionReadView,
  BlockActions,
  BlockDefinition,
} from "../types/BlockRuntime.js";
import type { BlockToolInput, BlockToolResult } from "../types/BlockTool.js";
import { block_tool_input_schema } from "../tool/BlockToolSchemas.js";
import { execute_block_action } from "./BlockActionExecution.js";
import { assert_public_execution_input } from "./BlockPrivateValues.js";

/** 取描述文本首行，用于工具描述中的动作摘要。 */
function first_line(text: string | undefined): string {
  return String(text || "").trim().split("\n")[0].trim();
}

/** 判断值是否为普通 JSON 对象。 */
function to_json_object(value: unknown): JsonObject | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as JsonObject;
}

/** 构造一次工具调用的失败结果。 */
function failure_result(
  block_name: string,
  action: string | null,
  message: string,
): ActionResult<BlockToolResult> {
  return {
    output: { success: false, block: block_name, action, message, error: message },
    messages: [],
  };
}

/** 编译为模型侧工具；没有动作时返回 null，不产生空壳工具。 */
export function compile_block_tool(record: BlockRuntimeRecord, host: BlockRuntimeHost): AgentTool | null {
  const { block } = record;
  const block_name = String(block.name || "").trim();
  if (!block_name) return null;
  if (Object.keys(block.actions || {}).length === 0) return null;
  return define_agent_tool<BlockToolInput>({
    summarize: block.summarize,
    description: describe_tool(block),
    is_available: context => !record.retired && !session_denial(block, context.session_kind),
    input_schema: block_tool_input_schema,
    execute: async (input: BlockToolInput, call_context: ToolCallContext) =>
      await record.use(() => invoke_tool(block, host, call_context, input)),
  });
}

/** 编译为按检查点索引的处理器集合。 */
export function compile_session_hooks(record: BlockRuntimeRecord, host: BlockRuntimeHost): ToolHookSet {
  const { block } = record;
  const block_name = String(block.name || "").trim();
  const pipeline: Record<string, readonly PipelineHook[]> = {};
  const guard: Record<string, readonly GuardHook[]> = {};
  const effect: Record<string, readonly EffectHook[]> = {};
  if (!block_name) return Object.freeze({ pipeline, guard, effect });

  // system() 并入 system_context 检查点：Block 只有一个位置写 system 内容，
  // 不再需要判断「静态说明写 system() 还是 pipeline」。
  if (typeof block.system === "function") {
    const handler = create_system_handler(block, host);
    pipeline[SESSION_HOOK_POINTS.system_context] = [(value, context) => record.use(() => handler(value, context))];
  }

  for (const [point_name, handlers] of Object.entries(block.session_hooks?.pipeline ?? {})) {
    const compiled = handlers.map((handler): PipelineHook =>
      async (value, call_context: ToolCallContext) =>
        await record.use(() => handler({
          context: host.context_for(block_name, call_context),
          value,
          block: block_name,
        })));
    pipeline[point_name] = [...(pipeline[point_name] ?? []), ...compiled];
  }

  for (const [point_name, handlers] of Object.entries(block.session_hooks?.guard ?? {})) {
    const compiled = handlers.map((handler): GuardHook =>
      async (value, call_context: ToolCallContext) => {
        await record.use(() => handler({
          context: host.context_for(block_name, call_context),
          value,
          block: block_name,
        }));
      });
    guard[point_name] = [...(guard[point_name] ?? []), ...compiled];
  }

  for (const [point_name, handlers] of Object.entries(block.session_hooks?.effect ?? {})) {
    const compiled = handlers.map((handler): EffectHook => {
      if (point_name === SESSION_HOOK_POINTS.turn_committed && !handler.handler_id?.trim()) {
        throw new Error(`Block ${block_name} completion handlers require a stable handler_id`);
      }
      return Object.assign(async (value: JsonValue, call_context: ToolCallContext) => {
        await record.use(() => handler({
          context: host.context_for(block_name, call_context),
          value,
          block: block_name,
        }));
      }, { handler_id: `block:${block_name}:${handler.handler_id ?? point_name}` });
    });
    effect[point_name] = [...(effect[point_name] ?? []), ...compiled];
  }

  return Object.freeze({
    pipeline: Object.freeze(pipeline),
    guard: Object.freeze(guard),
    effect: Object.freeze(effect),
  });
}

/**
 * 派生模型侧工具描述。
 *
 * 关键点（中文）：只列动作 id 与一行摘要，参数 schema 留给省略 action 的
 * 索引响应，避免每个动作的完整 schema 常驻工具描述。
 */
function describe_tool(block: BlockDefinition): string {
  const title = String(block.title || block.name || "").trim();
  const description = String(block.description || "").trim();
  const actions = Object.entries(block.actions || {}).sort(([left], [right]) =>
    left.localeCompare(right),
  );
  const header = description || title || `Block "${block.name}".`;
  if (actions.length === 0) return header;
  return [
    header,
    "",
    "Actions (omit \"action\" to list them with their input schema):",
    ...(Object.keys(block.events ?? {}).length ? ["Omit action for subscription inputs and approval policies. Events are not actions."] : []),
    ...actions.map(([action_id, action]) => `- ${action_id}: ${first_line(action.description)}`),
  ].join("\n");
}

/** 把 `system()` 编译为 system_context 处理器。 */
function create_system_handler(block: BlockDefinition, host: BlockRuntimeHost): PipelineHook {
  const block_name = String(block.name || "").trim();
  return async (value, call_context: ToolCallContext) => {
    const context = host.context_for(block_name, call_context);
    if (typeof block.availability === "function") {
      const availability = await block.availability(context);
      if (!availability.available) return value;
    }
    const text = String(
      await block.system?.(context, context.snapshot) ?? "",
    ).trim();
    if (!text) return value;
    const current = value as { blocks?: SessionSystemBlock[] };
    return {
      ...(value as Record<string, unknown>),
      blocks: [
        ...(Array.isArray(current.blocks) ? current.blocks : []),
        { source: "block", name: block_name, content: text } satisfies SessionSystemBlock,
      ],
    } as unknown as JsonValue;
  };
}

/**
 * 执行一次工具调用。
 *
 * 关键点（中文）
 * - 省略 action 时返回动作索引，成功语义与索引调用一致。
 * - 环境组装交给容器运行时端口；本方法只做协议适配。
 * - 失败永远返回结果而不是抛错，保证模型能看到可读边界说明。
 */
async function invoke_tool(
  block: BlockDefinition,
  host: BlockRuntimeHost,
  call_context: ToolCallContext,
  input: BlockToolInput,
): Promise<ActionResult<BlockToolResult>> {
  try {
    if (block.name !== "shell") assert_public_execution_input(input, call_context.interactions);
  } catch {
    return failure_result(block.name, "", "Private input is not supported by City Block execution yet; the call was blocked before execution.");
  }
  const block_name = String(block.name || "").trim();
  const action_id = typeof input?.action === "string" ? input.action.trim() : "";
  const denied = session_denial(block, call_context.session_kind);
  if (denied) return failure_result(block_name, action_id || null, denied);
  const args = to_json_object(input?.args ?? {}) ?? {};

  if (!action_id) {
    return {
      output: {
        success: true,
        block: block_name,
        action: null,
        message: `${Object.keys(block.actions || {}).length} action(s) available on block "${block_name}"`,
        data: build_index_data(block),
      },
      messages: [],
    };
  }

  const action = block.actions && Object.hasOwn(block.actions, action_id) ? block.actions[action_id] : undefined;
  if (!action) {
    return failure_result(
      block_name,
      action_id,
      `Block "${block_name}" does not implement action "${action_id}"`,
    );
  }

  try {
    const result = await execute_block_action({
      host,
      block_name,
      action_name: action_id,
      action,
      payload: args as JsonValue,
      site: call_context,
    });
    return {
      output: {
        success: result.success,
        block: block_name,
        action: action_id,
        message:
          String(result.message || result.error || "").trim() ||
          (result.success ? "block action completed" : "block action failed"),
        ...(result.error ? { error: result.error } : {}),
        ...(result.data === undefined
          ? {}
          : {
              data: to_json_object(result.data) || {
                kind: "json",
                value: result.data as JsonValue,
              },
            }),
      },
      messages: result.messages || [],
    };
  } catch (error) {
    return failure_result(block_name, action_id, String(error));
  }
}

/** 复制公开事件契约；工具索引仅取订阅所需字段。 */
export function event_summaries(block: BlockDefinition) {
  return Object.entries(block.events ?? {}).sort(([a], [b]) => a.localeCompare(b))
    .map(([name, { description, input, output }]) => structuredClone({ name, description, input, output }));
}

/** 只在按需索引中列出订阅入口，完整事件输出留给 Registry 查询。 */
function build_index_data(block: BlockDefinition): JsonObject {
  const actions = Object.entries(block.actions || {})
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([action_id, action]) => to_action_summary(action_id, action));
  return {
    block: block.name,
    title: String(block.title || block.name || "").trim(),
    description: String(block.description || "").trim(),
    events: event_summaries(block).map(({ name, description, input }) => ({ name, description, input })),
    actions: actions.map((action) => ({
      action: action.name,
      description: action.description,
      access: action.access,
      approval: action.approval,
      returns: action.returns,
      has_input_schema: action.has_input_schema,
      ...(action.input_schema ? { input_schema: action.input_schema } : {}),
    })),
  };
}

/** 把一个 action 定义投影为索引条目。 */
export function to_action_summary(
  action_id: string,
  action: NonNullable<BlockActions>[string],
): BlockActionReadView {
  return {
    name: action_id,
    description: String(action.description || "").trim(),
    access: action.access === "write" ? "write" : "read",
    approval: action.approval ?? false,
    returns: String(action.returns || "").trim(),
    has_input_schema: Boolean(action.input_schema),
    ...(action.input_schema ? { input_schema: action_schema(action.input_schema) } : {}),
    ...(action.examples ? { examples: action.examples } : {}),
    has_command: Boolean(action.command),
    has_api: Boolean(action.api),
  };
}

/** 会话用途限制同时适用于工具目录、索引和主动调用。 */
export function session_denial(block: BlockDefinition, kind?: string): string | undefined {
  const blocked = block.blocked_session_kinds;
  return kind && blocked && Object.hasOwn(blocked, kind) ? blocked[kind] : undefined;
}

/** 装载前校验实际 JS 导出，保证能力目录不会因错拼字段或无效检查点而部分发布。 */
export function validate_block_definition(block: BlockDefinition): void {
  const invalid = (key: string): never => { throw new Error(`Invalid Block declaration: ${block.name}.${key}`); };
  for (const key of ["hooks", "watches", "compile_tool", "compile_hooks"]) if (key in block) invalid(key);
  for (const key of ["system", "initialize", "dispose", "availability"] as const) {
    if (block[key] !== undefined && typeof block[key] !== "function") invalid(key);
  }
  for (const group of ["actions", "events", "session_hooks", "blocked_session_kinds"] as const) {
    const value = block[group];
    if (value !== undefined && (!value || typeof value !== "object" || Array.isArray(value))) invalid(group);
  }
  for (const [key, action] of Object.entries(block.actions ?? {})) {
    if (!key || key.trim() !== key || typeof action?.execute !== "function") invalid(`actions.${key}`);
    if (action.approval !== undefined && ![true, false, "always"].includes(action.approval)) invalid(`actions.${key}.approval`);
  }
  const schema = z.record(z.string(), z.json());
  for (const [key, watch] of Object.entries(block.events ?? {})) {
    if (!key || key.trim() !== key || Object.hasOwn(block.actions ?? {}, key)
      || typeof watch?.start !== "function" || typeof watch.description !== "string"
      || !schema.safeParse(watch.input).success || !schema.safeParse(watch.output).success) invalid(`events.${key}`);
  }
  for (const [kind, reason] of Object.entries(block.blocked_session_kinds ?? {})) {
    if (!kind.trim() || typeof reason !== "string" || !reason.trim()) invalid(`blocked_session_kinds.${kind}`);
  }
  for (const [group, points] of Object.entries(block.session_hooks ?? {})) {
    if (!["pipeline", "guard", "effect"].includes(group) || !points || typeof points !== "object" || Array.isArray(points)) invalid(group);
    for (const [key, handlers] of Object.entries(points)) {
      if (!Array.isArray(handlers) || handlers.some(handler => typeof handler !== "function")) invalid(`${group}.${key}`);
    }
  }
  const ids = new Set<string>();
  for (const handler of block.session_hooks?.effect?.[SESSION_HOOK_POINTS.turn_committed] ?? []) {
    const id = handler.handler_id?.trim();
    if (!id || ids.has(id)) throw new Error(`Block ${block.name} completion handlers require a unique stable handler_id`);
    ids.add(id);
  }
}
