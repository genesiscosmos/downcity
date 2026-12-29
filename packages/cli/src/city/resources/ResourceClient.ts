/**
 * CLI/TUI 共用资源客户端。先发现并握手当前 City，无宿主时只允许配置与纯历史浏览。
 * 不自动启动宿主、装配 Agent、使用默认端口或按 daemon 启动快照推断 loaded。
 */
import { randomUUID } from "node:crypto";
import { is_model_reference } from "@downcity/type";
import { with_target, type CityTargets } from "./CityTargets.js";
import { City, Town, read_city_host_state, type CityHostState } from "@downcity/city";
import { validate_resource_input, ResourceService, ResourceStore, ResourceCoordinator, RootLease, resolve_resource_root, LocalHostClient, ResourceError, TownConnectionRepository, LocalSettingRepository, LocalTownHost, resolve_local_agent_model } from "@downcity/city/local";

/** 资源客户端的显式上下文；不修改进程环境变量。 */
export interface ResourceClientOptions {
  /** --root 优先于环境变量和用户默认目录。 */
  root?: string;
  /** 单次管理请求时限，毫秒。 */
  timeout_ms?: number;
  /** CLI 断开等待的取消信号，不发送 Session stop。 */
  abort_signal?: AbortSignal;
}

/** 公开操作仅连接已运行的目标。连接失败、授权失败和写入结果未知均不得切换传输或重试。 */
export async function with_resource_city<T>(target: CityTargets, run: (city: City) => Promise<T>, signal: AbortSignal): Promise<T> {
  if (target.current !== "local") {
    const fingerprint = target.targets[target.current];
    if (!fingerprint) throw new Error("Unknown City target");
    return with_target(fingerprint, run, signal);
  }
  const city = new City({ endpoint: resolve_resource_root() });
  const disconnect = () => { void city.close().catch(() => {}); };
  signal.addEventListener('abort', disconnect, { once: true });
  try {
    // SDK 默认会在离线时启动宿主；CLI 只允许显式的 city on 启动。
    await city.start(async () => { throw new ResourceError("host_offline", "Start City explicitly with city on", 5); });
    return await run(city);
  } finally {
    signal.removeEventListener('abort', disconnect);
    await city.close();
  }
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
    const readonly = ["agent.list", "agent.get", "agent.deletion.inspect", "agent.deletion.result", "group.list", "workspace.list", "workspace.get", "session.list", "session.get", "session.history", "session.receipt", "config.token.list", "config.token.get", "config.block.get", "config.env.get"].includes(method);
    if (method.startsWith("session.") && !readonly) throw new ResourceError("host_offline", "Start City explicitly with city on or open Desktop before executing this command", 5);
    // 配置写入的同步校验必须先准备好；纯列表查询不加载 Block 运行时。
    const block_config = method === "config.block.set" ? await import("@downcity/blocks") : undefined;
    const lease = readonly ? RootLease.acquire_read(this.root_path) : RootLease.acquire_write(this.root_path);
    let store: ResourceStore | undefined;
    let service: ResourceService | undefined;
    let town_host: LocalTownHost | undefined;
    let town: Town | undefined;
    try {
      // 租约内重查，避免离线判断与宿主启动之间的竞争。
      if (await read_city_host_state(this.root_path)) throw new ResourceError("host_unreachable", "City became active; retry against its management channel", 5, true);
      store = new ResourceStore(this.root_path, !readonly, readonly);
      const current_store = store;
      if (is_model_reference(input.model) && method.startsWith("agent.") && store.database) {
        const town_connections = new TownConnectionRepository(store.database);
        town_connections.migrate();
        town_host = new LocalTownHost({ database: store.database, town_connections, root_path: this.root_path, settings: new LocalSettingRepository(store.database) });
        town = new Town("cli_model_selection", town_host.options);
        town_host.attach(town);
        await town_host.local?.restore();
      }
      const selection_town = town;
      service = new ResourceService({ root_path: this.root_path, agents: store.agents, groups: store.groups, workspaces: store.workspaces, coordinator: new ResourceCoordinator(), immutable: readonly,
        resolve_model: selection_town ? async (model_id) => {
          return resolve_local_agent_model(model_id, selection_town);
        } : undefined,
        block_configuration_agent_ids: block_config
          ? (block_id, config) => block_config.read_block_configuration_agent_ids(this.root_path, block_id, config)
          : undefined,
        agent_references: async (agent_id) => {
          const { read_block_agent_references } = await import("@downcity/blocks");
          return [...current_store.agent_references(agent_id), ...await read_block_agent_references(this.root_path, agent_id, readonly)];
        },
      });
      await service.agents.deletion.restore_admission();
      const data = await service.dispatch(method, input);
      return { data, meta: { root_path: this.root_path, host: null, source: "local", observed_at: new Date().toISOString() } };
    } finally {
      try { await service?.dispose(); await town?.close(); await town_host?.dispose(); }
      finally { try { store?.close(); } finally { lease.release(); } }
    }
  }
}
