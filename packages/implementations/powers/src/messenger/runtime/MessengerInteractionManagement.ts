/** Messenger 的通道管理事实源：已验证接收位置、显式授权和响应审计。
 * 授权变更与人工响应共用串行提交链；核心宿主在链内执行最终请求校验。
 */
import { MessengerAccessService } from "../access/MessengerAccessService.js";
import { parse_interaction_management } from "../storage/MessengerInteractionManagementStore.js";
import type { MessengerAgentResources } from "./MessengerAgentResources.js";
import { randomUUID as random_uuid } from "node:crypto";
import type { PowerLifecycleContext, PowerInteractionManagementAuthority, PowerInteractionManagementSnapshot, PowerInteractionManagementGrant, PowerInteractionRecipient, PowerJsonValue } from "@downcity/city/power";

/** 生命周期实例持有唯一授权状态，模型 Action 不获得写入口。 */
export class MessengerInteractionManagement implements PowerInteractionManagementAuthority {
  private chain: Promise<unknown> = Promise.resolve();
  private readonly files;
  private readonly access: MessengerAccessService;

  constructor(private readonly context: PowerLifecycleContext, private readonly resources: MessengerAgentResources) {
    this.files = context.storage.files;
    this.access = new MessengerAccessService({ data_path: context.storage.path });
  }

  /** 快照等待所有已接纳的变更提交。 */
  async snapshot(): Promise<PowerInteractionManagementSnapshot> { await this.chain; return await this.read(); }

  /** 授权、撤权和响应提交按同一顺序生效。 */
  with_management<T>(operation: (snapshot: PowerInteractionManagementSnapshot) => Promise<T>): Promise<T> {
    return this.serial(async () => {
      const snapshot = await this.read();
      // 历史授权仍可由 Desktop 撤销，但不向 City 提交非本人的审批权限。
      return await operation({ ...snapshot, grants: snapshot.grants.filter(grant => this.is_owner(grant)) });
    });
  }

  private is_owner(recipient: PowerInteractionRecipient): boolean {
    return this.access.snapshot({ provider: "telegram", account_id: recipient.issuer }).owner_id === recipient.subject_id;
  }

  /** 身份由 City 的 Connector 对象能力入口验证；观测不自动授权。 */
  async observe_recipient(recipient: PowerInteractionRecipient): Promise<void> {
    if (recipient.channel !== "telegram" || recipient.chat_type !== "private" || recipient.chat_id !== recipient.subject_id || recipient.thread_id) return;
    await this.serial(async () => {
      const snapshot = await this.read();
      const existing = snapshot.recipients.find(entry => entry.principal_id === recipient.principal_id);
      if (existing && JSON.stringify(existing) === JSON.stringify(recipient)) return;
      snapshot.recipients = snapshot.recipients.filter(entry => entry.principal_id !== recipient.principal_id);
      snapshot.recipients.push(structuredClone(recipient));
      await this.save(snapshot);
    });
  }

  /** 仅记录引用、认证身份和提交结果，永不记录问题答案或凭据。 */
  async audit_response(record: PowerJsonValue): Promise<void> {
    await this.files.append_file("interaction-management/responses.jsonl", JSON.stringify(record) + "\n");
  }

  /** 只处理 Messenger 注册的宿主管理动作，不暴露为模型 Action。 */
  async invoke(action_id: string, input: unknown): Promise<unknown> {
    const source = input as Record<string, unknown> | undefined;
    const agent_ids = Array.isArray(source?.agent_ids) ? source.agent_ids.filter((id): id is string => typeof id === "string") : [];
    const commit = async () => await this.invoke_serial(action_id, input);
    return action_id === "interactions.grant" ? await this.resources.with_agents(agent_ids, commit) : await commit();
  }

  /** 仅在准入有效时提交，授权与响应共享同一个串行链。 */
  private async invoke_serial(action_id: string, input: unknown): Promise<unknown> {
    return await this.serial(async () => {
      const snapshot = await this.read();
      const agents = await this.context.system.list_agents();
      const source = input as Record<string, unknown> | undefined;
      if (action_id === "interactions.grant") {
        const recipient = snapshot.recipients.find((entry) => entry.principal_id === source?.principal_id);
        const agent_ids = Array.isArray(source?.agent_ids) ? [...new Set(source.agent_ids)] : [];
        if (!recipient || !agent_ids.length || agent_ids.some((id) => typeof id !== "string" || !agents.some(agent => agent.agent_id === id))) {
          throw new Error("Choose a verified Telegram private chat and existing Agents");
        }
        if (!this.is_owner(recipient)) throw new Error("Only the paired Telegram owner can receive approvals");
        const current = snapshot.grants.find((grant) => grant.principal_id === recipient.principal_id);
        if (current && current.issuer === recipient.issuer && current.subject_id === recipient.subject_id && current.chat_id === recipient.chat_id
          && JSON.stringify([...current.agent_ids].sort()) === JSON.stringify([...agent_ids].sort())) return current;
        const grant: PowerInteractionManagementGrant = { ...recipient, grant_id: random_uuid(),
          agent_ids: agent_ids as string[], created_by: "host", created_at: new Date().toISOString() };
        snapshot.grants = snapshot.grants.filter((entry) => entry.principal_id !== recipient.principal_id);
        snapshot.grants.push(grant);
        await this.save(snapshot);
        await this.files.append_file("interaction-management/management-audit.jsonl", JSON.stringify({ action: "grant", ...grant }) + "\n");
        return grant;
      }
      if (action_id === "interactions.revoke") {
        snapshot.grants = snapshot.grants.filter((entry) => entry.grant_id !== source?.grant_id);
        await this.save(snapshot);
        await this.files.append_file("interaction-management/management-audit.jsonl", JSON.stringify({ action: "revoke", grant_id: source?.grant_id, created_by: "host", at: Date.now() }) + "\n");
        return { revoked: true };
      }
      throw new Error("Unknown Interaction management action");
    });
  }

  private async read(): Promise<PowerInteractionManagementSnapshot> {
    if (!await this.files.path_exists("interaction-management/management.json")) return { recipients: [], grants: [] };
    return parse_interaction_management((await this.files.read_file("interaction-management/management.json")).toString());
  }

  private async save(snapshot: PowerInteractionManagementSnapshot): Promise<void> {
    await this.files.write_file_atomically("interaction-management/management.json", JSON.stringify(snapshot));
  }

  private serial<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.chain.then(operation);
    this.chain = next.catch(() => undefined);
    return next;
  }
}
