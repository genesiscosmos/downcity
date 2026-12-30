/**
 * CLI/TUI 共用资源客户端。先发现并握手当前 City，无宿主时只允许配置与纯历史浏览。
 * 不自动启动宿主、装配 Agent、使用默认端口或按 daemon 启动快照推断 loaded。
 */
import { randomUUID } from "node:crypto";
import { with_target, type CityTargets } from "./CityTargets.js";
import { City, type CityHostState } from "@downcity/city";
import { type ResourceService, validate_resource_input, dispatch_offline_resource, resolve_resource_root, LocalHostClient, ResourceError } from "@downcity/city/local";

/** 资源客户端的显式上下文；不修改进程环境变量。 */
export interface ResourceClientOptions {
  /** --root 优先于环境变量和用户默认目录。 */
  root?: string;
  /** 单次管理请求时限，毫秒。 */
  timeout_ms?: number;
  /** CLI 断开等待的取消信号，不发送 Session stop。 */
  abort_signal?: AbortSignal;
}

/** 仅 SDK 在调用业务前明确确认宿主离线时允许选择离线实现。 */
export class LocalCityOffline extends ResourceError {}

/** 公开操作仅连接已运行的目标。连接失败、授权失败和写入结果未知均不得切换传输或重试。 */
export async function with_resource_city<T>(target: CityTargets, run: (city: City) => Promise<T>, signal: AbortSignal): Promise<T> {
  if (target.current !== "local") {
    const fingerprint = target.targets[target.current];
    if (!fingerprint) throw new Error("Unknown City target");
    return with_target(fingerprint, run, signal);
  }
  return with_running_city(resolve_resource_root(), run, signal, "Start City explicitly with city on");
}

const session_offline_message = "Start City explicitly with city on or open Desktop before executing this command";

/** 使用已选本机数据根连接 SDK，禁止隐式启动或失败重发。 */
export async function with_running_city<T>(root_path: string, run: (city: City) => Promise<T>, signal?: AbortSignal, offline_message = session_offline_message): Promise<T> {
  const city = new City({ endpoint: root_path });
  if (city.mode !== "local") throw new TypeError("Expected a local City directory");
  const disconnect = () => { void city.close().catch(() => {}); };
  signal?.addEventListener('abort', disconnect, { once: true });
  try {
    // SDK 默认会在离线时启动宿主；CLI 只允许显式的 city on 启动。
    await city.start(async () => { throw new LocalCityOffline("host_offline", offline_message, 5); });
    return await run(city);
  } finally {
    signal?.removeEventListener('abort', disconnect);
    await city.close();
  }
}

/** Chat 命令与 TUI 均通过 Agent 的 SDK 引用创建，只带回关闭连接后仍有效的地址。 */
export function create_chat_session(root_path: string, agent_id: string, type: string, workspace_id?: string, kind?: string) {
  if (type !== 'chat' && type !== 'work') throw new ResourceError('usage_error', 'type must be chat or work', 2);
  if (type === 'work' && !workspace_id) throw new ResourceError('usage_error', 'Work requires a registered Workspace', 2);
  const session_kind = kind ?? (type === 'work' ? 'work' : 'cli');
  validate_resource_input('session.create', { agent: agent_id, type, kind: session_kind, ...(type === 'work' ? { workspace: workspace_id } : {}) });
  return with_running_city(root_path, async city => {
    const created = await city.agents.ref(agent_id).sessions.create({
      type, kind: session_kind,
      workspace_id: type === 'work' ? workspace_id : undefined,
    });
    return { id: created.id, type: created.type, kind: created.kind, workspace_id: created.workspace_id };
  });
}

/** 本机维护与 TUI 专用：保留详细投影、等待期间取消与只读回执核实、离线租约。 */
export class ResourceClient {
  /** 已规范化的数据根路径，适用于输出 meta。 */
  readonly root_path: string;
  /** 仅握手完成后保存，错误响应也能准确携带已验证宿主身份。 */
  private observed_host: CityHostState | null = null;

  /** 当前调用已观察事实，不能把未经核对的发现描述当作运行身份。 */
  get_meta() {
    return { root_path: this.root_path, host: this.observed_host ? { owner: this.observed_host.owner, instance_id: this.observed_host.instance_id } : null, source: this.observed_host ? "host" : "local", observed_at: new Date().toISOString() };
  }

  constructor(private readonly options: ResourceClientOptions = {}) { this.root_path = resolve_resource_root(options.root); }

  /** 执行一个白名单资源用例并附上本次已验证的宿主/观察信息。 */
  async call(method: string, input: Record<string, unknown> = {}) {
    if (["agent.delete", "agent.deletion.execute"].includes(method) && input.operation_id === undefined) input = { ...input, operation_id: randomUUID() };
    validate_resource_input(method, input);
    const client = await LocalHostClient.connect({ root_path: this.root_path, handshake_timeout_ms: Math.min(this.options.timeout_ms ?? 5000, 5000), abort_signal: this.options.abort_signal });
    if (client) {
      const state = client.state;
      this.observed_host = state;
      try {
        let data: unknown;
        try {
          const initializes_workspace = method === "workspace.initialize" || (method === "workspace.register" && input.initialize_dependencies === true);
          const default_timeout_ms = initializes_workspace ? 365_000 : method === "session.send" ? 305_000 : 30_000;
          data = await client.call(method, input, { timeout_ms: this.options.timeout_ms ?? default_timeout_ms, abort_signal: this.options.abort_signal });
        } catch (error) {
          if (["agent.delete", "agent.deletion.execute"].includes(method) && error instanceof ResourceError && [5, 7, 130].includes(error.exit_code)) {
            throw new ResourceError(error.code, error.message, error.exit_code, error.retryable, { operation_id: input.operation_id, outcome: "unknown", ...error.details });
          }
          if (method !== "session.send" || !(error instanceof ResourceError) || ![5, 7, 130].includes(error.exit_code) || typeof input.request_id !== "string") throw error;
          // 不重发 prompt。独立只读连接核对同一 request_id，原客户端取消不能取消核实。
          try {
            const verified = await new ResourceClient({ root: this.root_path, timeout_ms: 5_000 }).call("session.receipt", input);
            const receipt = verified.data as Awaited<ReturnType<ResourceService["sessions"]["receipt"]>>;
            if (receipt.completed && error.exit_code !== 130) {
              if (!receipt.result?.success) throw new ResourceError("turn_failed", receipt.result?.error ?? "Turn failed or stopped", 8, false, receipt);
              return { data: receipt, meta: verified.meta };
            }
            throw new ResourceError(error.code, error.message, error.exit_code, error.retryable, { ...receipt, outcome: receipt.accepted ? "accepted" : "not_accepted" });
          } catch (recovery_error) {
            if (recovery_error instanceof ResourceError && (recovery_error.exit_code === 8 || recovery_error.details.outcome === "accepted" || recovery_error.details.outcome === "not_accepted")) throw recovery_error;
            throw new ResourceError(error.code, error.message, error.exit_code, false, { request_id: input.request_id, session_address: { agent_id: input.agent, type: input.type ?? "work", session_id: input.session_id }, outcome: "unknown", recovery_error: recovery_error instanceof ResourceError ? recovery_error.code : "internal_error" });
          }
        }
        return { data, meta: { root_path: this.root_path, host: { owner: state.owner, instance_id: state.instance_id }, source: "host", observed_at: new Date().toISOString() } };
      } finally { await client.close(); }
    }
    const data = await dispatch_offline_resource(this.root_path, method, input, () => import("@downcity/blocks"));
    return { data, meta: { root_path: this.root_path, host: null, source: "local", observed_at: new Date().toISOString() } };
  }
}
