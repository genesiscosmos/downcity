/** 本地 Agent 和 Workspace 装配。模型与工具绑定属于运行实例，具体沙箱由发行入口提供。 */
import { agent_models } from '../repositories/AgentModels.js';
import type { DowntownRuntime } from '../../city/types/DowntownRuntime.js';
import { SshWorkspace } from '@downcity/workspace-ssh';
import type { WorkspaceRuntime } from '@downcity/type/workspace';
import { stat } from 'node:fs/promises';
import { ResourceError } from '../resources/ResourceError.js';
import { resolve_workspace_ssh_access, resolve_local_agent_env, type LocalAgentConfig, type LocalWorkspaceConfig } from '../product.js';
import type { LocalHostOptions } from '../types/LocalHost.js';
import type { LocalBlockPlatform } from '../blocks/LocalBlockPlatform.js';
import {
  Agent,
  DeferredModelClient,
  type AgentOptions,
} from "@downcity/agent";
import type { ModelReference, ModelClient } from "@downcity/type";
import { is_model_reference, same_model, read_context_window } from "@downcity/type";
import { AskQuestionsTool } from "@downcity/agent/tools";
import { Shell, Workspace } from "../../index.js";
import os from 'node:os';

/** 统一合并持久身份、Block 行为和宿主注入的执行能力。 */
export function create_local_agent(config: LocalAgentConfig, blocks: LocalBlockPlatform,
  defaults: Parameters<LocalBlockPlatform['agent_behavior']>[1],
  runtime: Pick<AgentOptions, 'workspace' | 'resolve_model' | 'resolve_session_prompt' | 'resolve_work_workspace' | 'prepare_work_session'>): Agent {
  const behavior = blocks.agent_behavior(config, defaults);
  return new Agent({
    ...behavior,
    ...runtime,
    id: config.agent_id,
    approval_mode: config.approval_mode ?? 'ask',
    context_window: read_context_window(config.execution?.context_window),
    name: config.name,
    role: config.role,
    description: config.description,
    instruction: config.instruction || behavior.instruction,
    models: agent_models(config.execution),
    model: defaults.model ?? behavior.model,
    tools: { ...defaults.tools, ...behavior.tools },
  });
}

/** 独立宿主按 Downtown 绑定解析模型。 */
export function assemble_agent(config: LocalAgentConfig, blocks: LocalBlockPlatform, downtown: Pick<DowntownRuntime, "models">): Agent {
  return create_local_agent(config, blocks, { model: create_local_agent_model(config, downtown), tools: create_agent_tools() }, {
    resolve_model: (ref, binding_id) => create_bound_model(ref, downtown, undefined, binding_id),
  });
}

/** 登记与挂载不证明目录仍存在。SSH 路径只能由远端检查。 */
export async function require_project_directory(config: LocalWorkspaceConfig): Promise<void> {
  if (config.source?.kind === 'ssh') return;
  const directory = await stat(config.workspace_path).catch(() => undefined);
  if (!directory?.isDirectory()) throw new ResourceError('workspace_missing', 'Workspace directory is unavailable', 4);
}

/** 创建 Workspace 与其显式注入 Sandbox Provider 的 Shell。 */
export async function create_local_workspace(
  config: LocalWorkspaceConfig,
  root_path: string,
  create_sandbox_provider: LocalHostOptions["create_sandbox_provider"],
  process_env: NodeJS.ProcessEnv = process.env,
): Promise<WorkspaceRuntime> {
  if (config.source?.kind === "ssh") return new SshWorkspace({ id: config.workspace_id, name: config.name, host: config.source.host, root_path: config.workspace_path, canonical_root: true });
  await require_project_directory(config);
  const ssh = await resolve_workspace_ssh_access(root_path, config);
  return new Workspace({
    id: config.workspace_id,
    name: config.name,
    path: config.workspace_path,
    env: reload_workspace_env(config.workspace_path, root_path, process_env),
    shell: new Shell({
      sandbox_provider: create_sandbox_provider(ssh),
    }),
  });
}

/** 恢复默认模型时保留历史浏览；不明确的旧来源直到执行时才要求重选。 */
export function create_local_agent_model(config: LocalAgentConfig, downtown: Pick<DowntownRuntime, "models">): ModelClient | undefined {
  const model_reference = read_model_reference(config.execution?.model);
  if (!model_reference) return undefined;
  return create_bound_model(model_reference, downtown, read_reasoning_effort(config.execution), agent_models(config.execution).chat?.binding_id);
}

/** HTTP/RPC/工作 resolver 透传已确认身份；明确选择模型时捕获当前来源。 */
export async function resolve_local_agent_model(model: ModelReference, downtown: Pick<DowntownRuntime, "models">, reasoning_effort?: string, binding_id?: string): Promise<ModelClient> {
  if (!model) throw new Error("model is required");
  return create_bound_model(model, downtown, reasoning_effort, binding_id);
}

/** Downtown 句柄先捕获身份，执行解析目录只补元数据，绝不追随换号后的身份。 */
function create_bound_model(model: ModelReference, downtown: Pick<DowntownRuntime, "models">, reasoning_effort?: string, binding_id?: string): ModelClient {
  const model_id = model.id;
  const captured = downtown.models.client(model, { binding_id });
  return new LocalDeferredModelClient(model_id, async () => {
    const catalog = await downtown.models.list();
    const entry = catalog.items.find((item) => same_model(item.model, model));
    if (!entry) throw new Error("town_model_source_unavailable");
    const resolved = downtown.models.client(model, { binding_id: captured.binding_id });
    const reasoning = entry.reasoning;
    return { ...resolved, name: entry.name, context_window: entry.context_window,
      stream: (call, signal) => resolved.stream(reasoning_effort && reasoning?.efforts.some((effort) => effort.id === reasoning_effort)
        ? { ...call, reasoning: call.reasoning ?? { enabled: true, effort: reasoning_effort } } : call, signal) };
  }, captured.binding_id, model);
}

/** 创建 默认交互 Tool。 */
export function create_agent_tools(): NonNullable<AgentOptions["tools"]> {
  return {
    ask_user: AskQuestionsTool as unknown as NonNullable<AgentOptions["tools"]>[string],
  };
}

/** 重新读取 Workspace 的完整环境快照。 */
export function reload_workspace_env(
  workspace_path: string,
  root_path: string,
  process_env: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  return resolve_local_agent_env({
    root_path,
    workspace_path,
    process_env,
    home_path: os.homedir(),
  });
}

/**
 * 接入 SDK 的执行前模型解析，让预算与请求使用同一份真实模型。
 * 每次 resolve 重新读取绑定；历史浏览只读取已解析元信息，不触发网络。
 * 标准 stream 入口继承 SDK 实现，由其调用本类 resolve 后执行真实模型。
 */
class LocalDeferredModelClient extends DeferredModelClient {
  /** 最近一次执行解析的模型，仅用于同步元信息展示。 */
  private selected_model?: ModelClient;

  constructor(
    model_id: string,
    private readonly resolve_model: () => Promise<ModelClient>,
    binding_id?: string,
    model_reference?: ModelReference,
  ) {
    super(model_id, resolve_model, binding_id, model_reference);
  }

  /** 浏览不联网；执行 resolve 完成后提供真实名称。 */
  override get name(): string | undefined { return this.selected_model?.name; }

  /** 执行输入组装时更新真实窗口，不能沿用其他 Downtown 同 ID 模型的容量。 */
  override get context_window(): number | undefined { return this.selected_model?.context_window; }

  /** 覆写 SDK 的永久缓存；每次执行按当前 City 绑定解析完整客户端。 */
  override async resolve(): Promise<ModelClient> {
    const model = await this.resolve_model();
    if (model.id !== this.id || !same_model(model.model_reference, this.model_reference) || model.binding_id !== this.binding_id || model === this || typeof model.stream !== "function") {
      throw new Error(`Resolved model does not implement the selected ModelClient: ${this.id}`);
    }
    this.selected_model = model;
    return model;
  }
}

/** 从 Agent execution 读取可选的默认思考强度。 */
function read_reasoning_effort(execution: LocalAgentConfig["execution"]): string | undefined {
  return typeof execution?.reasoning_effort === "string" ? execution.reasoning_effort.trim() || undefined : undefined;
}

/** 读取完整结构化模型选择，不恢复旧编码字符串。 */
function read_model_reference(value: unknown): ModelReference | undefined {
  return is_model_reference(value) ? { ...value } : undefined;
}
