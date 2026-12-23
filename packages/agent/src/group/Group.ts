/** Group 群聊主体的本地实现。 */

import { ModelSet } from '@downcity/type';
import { DecisionDispatchStrategy } from "@/types/group/DispatchStrategy.js";
import type { DispatchStrategy, GroupDecisionModel } from "@/types/group/DispatchStrategy.js";
import type { StorageProvider, CityRuntime } from "@downcity/type";
import type { GroupContract, GroupOptions } from "@/types/group/Group.js";
import type { Agent } from "@/agent/Agent.js";
import { GroupSessions } from "@/group/GroupSessions.js";
import { AgentMemoryStorageProvider } from "@/agent/AgentMemoryStorage.js";
import { LocalGroupSessionStore } from "@/group/storage/LocalGroupSessionStore.js";

/** 构造和热更新共用同一套输入校验；发布前复制成员列表，避免外部原地修改。 */
function resolve_definition(id: string, options: Omit<GroupOptions, "id">, host: () => CityRuntime | undefined) {
  const models = new ModelSet(options.models, () => host()?.models);
  const injected = options.models?.decision === undefined ? options.model : undefined;
  const decision = () => {
    if (injected) return injected;
    const selection = models.resolve('decision');
    return selection ? host()?.decision_client?.(selection) : undefined;
  };
  const agents = new Map<string, Agent>();
  const members = Object.freeze(options.members.map((member) => {
    if (!member?.id) throw new Error("Group member requires an Agent");
    if (agents.has(member.id)) throw new Error(`Group member already exists: ${member.id}`);
    agents.set(member.id, member);
    return member;
  }));
  return {
    name: options.name?.trim() || id,
    instruction: options.instruction?.trim() || undefined,
    models,
    get model() { return decision(); },
    members,
    dispatch_strategy: options.dispatch_strategy ?? new DecisionDispatchStrategy({
      get model() { return decision(); },
      // 只在意愿阶段读取当前 Agent 的客户端，成员画像和持久化快照始终只含数据。
      member_model: agent_id => agents.get(agent_id)?.decision_model,
    }),
  };
}

/** Group 主体：只持有身份、成员、资源引用和群聊上下文集合。 */
export class Group implements GroupContract {
  readonly id: string;
  readonly sessions: GroupSessions;
  private definition: ReturnType<typeof resolve_definition>;

  get name(): string { return this.definition.name; }
  get instruction(): string | undefined { return this.definition.instruction; }
  get models(): ModelSet { return this.definition.models; }
  get model(): GroupDecisionModel | undefined { return this.definition.model; }
  get members(): readonly Agent[] { return this.definition.members; }
  get dispatch_strategy(): DispatchStrategy { return this.definition.dispatch_strategy; }

  /** 未加入容器时使用的隔离进程内存储。 */
  private storage_provider: StorageProvider = new AgentMemoryStorageProvider();
  /** 当前绑定的容器运行环境；独立运行时为空。 */
  private host?: CityRuntime;
  /** 延迟创建的 GroupSession 持久化 Store。 */
  private session_store?: LocalGroupSessionStore;

  constructor(options: GroupOptions) {
    this.id = String(options.id || "").trim();
    if (!this.id) throw new Error("Group requires a non-empty id");
    this.definition = resolve_definition(this.id, options, () => this.host);
    this.sessions = new GroupSessions(this);
  }

  /** 替换群的完整定义，保留群身份、会话实例和所有订阅。 */
  async update_definition(options: Omit<GroupOptions, "id">): Promise<void> {
    const next = resolve_definition(this.id, options, () => this.host);
    await this.sessions.update_definition(next, () => { this.definition = next; });
  }

  /**
   * 绑定容器运行环境；必须在创建或恢复 GroupSession 前完成。
   *
   * 关键点（中文）
   * - 与 Agent 使用同一套绑定语义：只收下容器推送的存储能力，不持有容器引用。
   */
  bind(host: CityRuntime): void {
    if (this.host) {
      if (this.host === host) return;
      throw new Error(`Group "${this.id}" is already bound to another container`);
    }
    if (this.session_store) {
      throw new Error(
        `Group "${this.id}" already used standalone storage; bind it before using GroupSessions`,
      );
    }
    this.host = host;
    this.storage_provider = host.storage;
  }

  /** 解除容器绑定并释放当前 Store，主体回到独立运行状态。 */
  async unbind(): Promise<void> {
    if (!this.host) return;
    await this.dispose_session_store();
    this.host = undefined;
    this.storage_provider = new AgentMemoryStorageProvider();
  }

  /** 获取或创建 Group 唯一的 Session Store。 */
  get_session_store(): LocalGroupSessionStore {
    if (this.session_store) return this.session_store;
    const scope = this.storage_provider.open_scope(["groups", this.id]);
    this.session_store = new LocalGroupSessionStore({
      files: scope.files,
      storage_root_path: scope.root_path,
      group_id: this.id,
    });
    return this.session_store;
  }

  /** 释放当前 GroupSession Store。 */
  async dispose_session_store(): Promise<void> {
    await this.session_store?.dispose();
    this.session_store = undefined;
  }

  /** 释放 Group 所拥有的全部群聊上下文。 */
  async dispose(): Promise<void> {
    if (this.host) {
      throw new Error(
        `Group "${this.id}" is bound to a container; release it with city.groups.remove(id)`,
      );
    }
    await this.sessions.dispose();
  }
}
