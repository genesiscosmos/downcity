/**
 * RemoteCity：浏览器和 Node 共用的 City HTTP 连接入口。
 * City 拥有凭据和派生 Agent 引用；Agent 发现始终经过服务端授权。
 */
import { sdk_fetch } from '../city/rpc/SdkTransport.js';
import { rpc_client } from '../city/rpc/Socket.js';
import { directory_client } from "../city/rpc/Registry.js";
import { RemoteAgentCore } from "./RemoteAgentCore.js";
import { HttpRemoteAgentTransport } from "./transports/HttpRemoteAgentTransport.js";
import type { RemoteCityOptions, RemoteCityAgentInfo } from "@/types/remote/RemoteCity.js";

/** 已确认可访问的远程 Agent。 */
export class RemoteCityAgent extends RemoteAgentCore {
  constructor(readonly info: RemoteCityAgentInfo, transport: HttpRemoteAgentTransport) { super(transport); }
  /** Agent 稳定标识。 */
  get id(): string { return this.info.id; }
  /** Agent 用户可见名称。 */
  get name(): string { return this.info.name; }
  /** Agent 对外能力说明。 */
  get description(): string { return this.info.description; }
}

/** 远程 City 的 Agent 发现入口。 */
class RemoteCityAgents {
  constructor(private readonly city: RemoteCity) {}

  /** 只列出当前凭据允许访问的 Agent。 */
  async list(): Promise<RemoteCityAgentInfo[]> {
    return directory_client(this.city.rpc).list_agents();
  }

  /** 查询身份并确认访问权限后返回可执行的 Agent 门面。 */
  async get(agent_id: string): Promise<RemoteCityAgent> {
    const id = agent_id.trim();
    if (!id) throw new Error("Agent ID is required");
    const info = await this.lookup(id);
    if (!info) throw new Error("Agent unavailable");
    return this.city.resolve_agent(info);
  }

  /** 单查读取本次授权后的摘要；不可见与不存在使用相同结果。 */
  async lookup(id: string): Promise<RemoteCityAgentInfo | null> {
    return directory_client(this.city.rpc).get_agent(id);
  }
}

/** City HTTP 客户端；连接目标是 City 根地址，无需调用方拼接 Agent 路径。 */
export class RemoteCity {
  readonly agents = new RemoteCityAgents(this);
  readonly rpc: ReturnType<typeof rpc_client>;
  private readonly url: string;
  private readonly token?: string;
  private readonly controller = new AbortController();
  private readonly resolved_agents = new Map<string, RemoteCityAgent>();
  private readonly cores = new Map<string, RemoteAgentCore>();

  constructor(options: RemoteCityOptions) {
    const url = new URL(options.url);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error("RemoteCity requires an HTTP/HTTPS root URL without credentials, query or hash");
    this.url = url.toString().replace(/\/+$/, "");
    this.token = options.token;
    this.rpc = rpc_client(this.url, this.token, this.controller.signal);
  }

  /** 每次重新读取可见项目，不缓存访问决定。 */
  async list_workspaces() {
    const items = await directory_client(this.rpc).list_workspaces();
    if (!items) throw Object.assign(Error('Workspace directory unavailable'), { status: 404 });
    return items;
  }

  /** 派生 Agent transport；同一 City 内按身份复用门面。 */
  resolve_agent(info: RemoteCityAgentInfo): RemoteCityAgent {
    this.controller.signal.throwIfAborted();
    const existing = this.resolved_agents.get(info.id);
    if (existing) return existing;
    const agent = new RemoteCityAgent(info, this.agent_transport(info.id));
    this.resolved_agents.set(info.id, agent);
    return agent;
  }

  /** 只按地址复用执行通道，不缓存身份查询或授权结果。 */
  agent_core(id: string): RemoteAgentCore {
    this.controller.signal.throwIfAborted();
    const existing = this.resolved_agents.get(id) ?? this.cores.get(id);
    if (existing) return existing;
    const core = new RemoteAgentCore(this.agent_transport(id));
    this.cores.set(id, core);
    return core;
  }

  private agent_transport(id: string) {
    return new HttpRemoteAgentTransport(`${this.url}/agents/${encodeURIComponent(id)}`, this.token, sdk_fetch(this.url, id));
  }

  /** 关闭发现请求和所有已解析 Agent 的执行通道。 */
  async close(): Promise<void> {
    this.controller.abort(new Error("RemoteCity closed"));
    await Promise.all([...this.resolved_agents.values(), ...this.cores.values()].map((agent) => agent.close()));
    this.resolved_agents.clear();
    this.cores.clear();
  }
}
