/** Messenger 自有 Agent 准入：跨 await 的路由/连接持有短占用，持久路由继续保护队列与回调。 */
import type { AgentResourceOwner, AgentResourceFinding } from "@downcity/city/block";
import type { BlockLifecycleContext, BlockJsonObject } from "@downcity/city/block";
import type { MessengerAccountConfig } from "../types/MessengerAccount.js";
import { read_messenger_agent_references, messenger_configuration_agent_ids } from "../storage/MessengerAgentReferences.js";

/** 一个 Messenger Runtime 的本地门禁；不等待网络或停止任何已受理工作。 */
export class MessengerAgentResources implements AgentResourceOwner {
  readonly id = "messenger";
  readonly configuration_agent_ids = messenger_configuration_agent_ids;
  private readonly closed_agents = new Set<string>();
  private readonly admissions = new Map<string, number>();

  constructor(
    private readonly context: BlockLifecycleContext,
    private readonly agents: Pick<import("@downcity/city/block").InstanceCity["agents"], "list">,
    private readonly accounts: () => readonly MessengerAccountConfig[],
    private readonly runtime_busy: () => boolean = () => false,
  ) {}

  /** QQ 与 Desktop 共用渠道资料，只提供路由和展示所需的字段。 */
  async list_agents() {
    return (await this.agents.list()).map(({ id, name, role }) => ({
      agent_id: id, name, ...(role?.length ? { role } : {}),
    }));
  }

  /** 持久 Conversation 保护 Inbox/Outbox/completion/交互，连接快照覆盖配置保存与连接替换之间的窗口。 */
  async inspect(agent_id: string): Promise<AgentResourceFinding[]> {
    const was_busy = this.runtime_busy();
    const details = await read_messenger_agent_references(this.context.storage.path, this.context.config.get(), agent_id);
    for (const account of this.accounts()) if (!account.agent_id || account.agent_id === agent_id) details.push({ kind: "messenger_runtime_account", account_id: account.account_id });
    if (was_busy || this.runtime_busy()) details.push({ kind: "messenger_worker", state: "in_flight" });
    if (this.admissions.has(agent_id)) details.push({ kind: "messenger_admission", agent_id, count: this.admissions.get(agent_id) });
    return details.map(detail => ({ owner: this.id, status: "blocked", kind: String(detail.kind), details: detail }));
  }

  /** 同步关闭目标，再拒绝尚未保存路由的在途操作；不存在长任务等待或跨锁结算。 */
  async guard(agent_id: string): Promise<() => void> {
    if (this.closed_agents.has(agent_id)) throw new Error("resource_busy: Messenger Agent guard already held");
    this.closed_agents.add(agent_id);
    if (this.admissions.has(agent_id) || this.runtime_busy()) {
      this.closed_agents.delete(agent_id);
      throw new Error("resource_busy: Messenger route or connection is being committed");
    }
    let released = false;
    return () => { if (!released) { released = true; this.closed_agents.delete(agent_id); } };
  }

  /** 同步写边界也检查门禁；目标已有持久路由时删除原本就会被拒绝。 */
  assert_available(agent_id: string): void {
    if (this.closed_agents.has(agent_id)) throw new Error("resource_busy: Messenger Agent resources are guarded");
  }

  /** 多目标授权提交持有全部目标准入，避免删除检查之后新增授权。 */
  async with_agents<T>(agent_ids: readonly string[], operation: () => Promise<T>): Promise<T> {
    const unique_ids = [...new Set(agent_ids)];
    const enter = async (index: number): Promise<T> => index === unique_ids.length
      ? await operation() : await this.with_agent(unique_ids[index]!, async () => await enter(index + 1));
    return await enter(0);
  }

  /** 先持本地占用，再从宿主核实目标存在；占用持续到路由真正写入。 */
  async with_agent<T>(agent_id: string, operation: () => Promise<T>): Promise<T> {
    this.assert_available(agent_id);
    this.admissions.set(agent_id, (this.admissions.get(agent_id) ?? 0) + 1);
    try {
      if (!(await this.list_agents()).some(agent => agent.agent_id === agent_id)) throw new Error(`Agent not found: ${agent_id}`);
      this.assert_available(agent_id);
      return await operation();
    } finally {
      const count = (this.admissions.get(agent_id) ?? 1) - 1;
      if (count) this.admissions.set(agent_id, count); else this.admissions.delete(agent_id);
    }
  }
}
