/**
 * City 持有 Messenger 的显式管理授权和已验证接收位置。
 * 写授权仅经 City 的宿主 invoke 入口；生命周期仅可观测认证身份、读取授权和提交人工响应。
 * 原 Session 持有唯一请求状态；此模块不保存待处理请求或答案，审计仅保存引用与决定。
 */
import { randomUUID } from "node:crypto";
import { approval_presentation } from "./CityInteractionPresentation.js";
import type { Agent, AgentInteractionReference } from "@downcity/agent";
import type { StorageProvider } from "@downcity/type/workspace";
import type { PowerInteractionReference, PowerInteractionResponse } from "@/power/types/PowerInteraction.js";
import type { PowerInteractionActor, PowerInteractionIdentity, PowerInteractionManagementGrant, PowerInteractionManagementHost, PowerInteractionManagementSnapshot, PowerInteractionPresentation, PowerInteractionRecipient } from "@/power/types/PowerInteractionManagement.js";

/** 不透明对象背后的平台认证事实；对象本身不可经 JSON 或模型参数重建。 */
interface ActorRecord {
  /** 平台认证身份，创建时复制。 */
  identity: PowerInteractionIdentity;
  /** 复用 Access 主体。 */
  principal_id: string;
  /** 对象能力到期时间，避免长期持有旧事件身份。 */
  expires_at: number;
  /** 可信 Bridge 已验证的普通公开问答来源。 */
  source?: { /** 原主体。 */ agent_id: string; /** 完整原引用。 */ reference: PowerInteractionReference };
}

/** 宿主授权写入与响应共用提交链，撤权和提交有明确先后顺序。 */
export class CityInteractionManagement {
  private readonly actors = new WeakMap<PowerInteractionActor, ActorRecord>();
  private chain: Promise<unknown> = Promise.resolve();
  private readonly files;

  constructor(storage: StorageProvider, private readonly get_agent: (agent_id: string) => Agent | null | undefined) {
    this.files = storage.open_scope(["city", "interaction-management"]).files;
  }

  /** 生命周期只有 Messenger 可以装配此入口；模型不持有它。 */
  host(): PowerInteractionManagementHost {
    return {
      create_interaction_actor: (input) => this.create_actor(input),
      interaction_management_snapshot: () => this.snapshot(),
      present_agent_interaction: (input) => this.present(input),
    };
  }

  /** 原子读取宿主持久事实；不存在时为空，损坏时拒绝继续授权。 */
  async snapshot(): Promise<PowerInteractionManagementSnapshot> {
    await this.chain;
    return await this.read();
  }

  /** 只处理宿主的保留管理动作，不暴露为 Power 模型 Action。 */
  async invoke(action_id: string, input: unknown): Promise<unknown> {
    return await this.serial(async () => {
      const snapshot = await this.read();
      const source = input as Record<string, unknown> | undefined;
      if (action_id === "interactions.grant") {
        const recipient = snapshot.recipients.find((entry) => entry.principal_id === source?.principal_id);
        const agent_ids = Array.isArray(source?.agent_ids) ? [...new Set(source.agent_ids)] : [];
        if (!recipient || !agent_ids.length || agent_ids.some((id) => typeof id !== "string" || !this.get_agent(id))) {
          throw new Error("Choose a verified Telegram private chat and existing Agents");
        }
        const current = snapshot.grants.find((grant) => grant.principal_id === recipient.principal_id);
        if (current && current.issuer === recipient.issuer && current.subject_id === recipient.subject_id && current.chat_id === recipient.chat_id
          && JSON.stringify([...current.agent_ids].sort()) === JSON.stringify([...agent_ids].sort())) return current;
        const grant: PowerInteractionManagementGrant = { ...recipient, grant_id: randomUUID(),
          agent_ids: agent_ids as string[], created_by: "host", created_at: new Date().toISOString() };
        snapshot.grants = snapshot.grants.filter((entry) => entry.principal_id !== recipient.principal_id);
        snapshot.grants.push(grant);
        await this.save(snapshot);
        await this.files.append_file("management-audit.jsonl", JSON.stringify({ action: "grant", ...grant }) + "\n");
        return grant;
      }
      if (action_id === "interactions.revoke") {
        snapshot.grants = snapshot.grants.filter((entry) => entry.grant_id !== source?.grant_id);
        await this.save(snapshot);
        await this.files.append_file("management-audit.jsonl", JSON.stringify({ action: "revoke", grant_id: source?.grant_id, created_by: "host", at: Date.now() }) + "\n");
        return { revoked: true };
      }
      throw new Error("Unknown Interaction management action");
    });
  }

  /** 身份只取 Connector 的认证事件；私聊观测不会自动生成管理授权。 */
  private async create_actor(input: Parameters<PowerInteractionManagementHost["create_interaction_actor"]>[0]): Promise<PowerInteractionActor> {
    const identity = structuredClone(input.identity);
    if (!input.principal_id || !identity.issuer || !identity.subject_id || !identity.chat_id) throw new Error("Missing authenticated platform identity");
    const actor = Object.freeze({ token: randomUUID() });
    this.actors.set(actor, { identity, principal_id: input.principal_id, source: structuredClone(input.source), expires_at: Date.now() + 5 * 60_000 });
    if (identity.channel === "telegram" && identity.chat_type === "private" && identity.chat_id === identity.subject_id && !identity.thread_id) {
      await this.serial(async () => {
        const snapshot = await this.read();
        const existing = snapshot.recipients.find((entry) => entry.principal_id === input.principal_id);
        const recipient = { ...identity, principal_id: input.principal_id };
        if (existing && JSON.stringify(existing) === JSON.stringify(recipient)) return;
        snapshot.recipients = snapshot.recipients.filter((entry) => entry.principal_id !== input.principal_id);
        snapshot.recipients.push(recipient);
        await this.save(snapshot);
      });
    }
    return actor;
  }

  /** 每次投递与打开都检查当前授权；完整操作不能展示时没有审批按钮。 */
  private async present(input: Parameters<PowerInteractionManagementHost["present_agent_interaction"]>[0]): Promise<PowerInteractionPresentation> {
    const snapshot = await this.snapshot();
    if (input.recipient && !this.authorized(snapshot, input.recipient, input.agent_id)) throw new Error("Interaction management authorization revoked");
    const agent = this.get_agent(input.agent_id);
    const item = (await agent?.interactions.list())?.find((entry) => same_reference(entry.reference, input.reference));
    if (!agent || !item?.can_respond || item.interaction.status !== "pending") throw new Error("Original Interaction is no longer available");
    const request = item.interaction.request;
    if (request.type === "question") {
      const payload = request.payload as { /** 原问题列表，仅检查形式。 */ questions?: { /** 原问题形式。 */ type?: string }[] };
      if (!Array.isArray(payload?.questions) || !payload.questions.length || payload.questions.some((question) => question.type === "secret")) {
        return { text: "此请求需要宿主专用入口，请在原 Session 回答。私密内容请勿发送到聊天。", can_approve: false };
      }
      return { text: "", request_snapshot: JSON.stringify(request), can_approve: false };
    }
    if (request.type !== "approval" || !input.recipient) return { text: "请在原 Session 的宿主界面处理此请求。", can_approve: false };
    const text = approval_presentation(agent, input.reference, request);
    if (!text) return { text: "完整操作内容无法在聊天中展示，请到原 Session 的宿主审批界面核对并批准或拒绝。", can_approve: false };
    return { text, request_snapshot: JSON.stringify(request), can_approve: true };
  }

  /** 最终授权在 City 提交链内重查，原 Session 再串行验证 Turn、waiter 与准确请求快照。 */
  async respond(input: PowerInteractionResponse): Promise<unknown> {
    return await this.serial(async () => {
      const actor = input.actor && this.actors.get(input.actor);
      if (!actor || actor.expires_at < Date.now()) throw new Error("Authenticated Connector actor required");
      const snapshot = await this.read();
      const managed = this.authorized(snapshot, { ...actor.identity, principal_id: actor.principal_id }, input.agent_id)
        && snapshot.grants.some((grant) => grant.grant_id === input.management_grant_id && grant.principal_id === actor.principal_id);
      const source = actor.source?.agent_id === input.agent_id && same_reference(actor.source.reference, input.reference);
      const agent = this.get_agent(input.agent_id);
      const item = (await agent?.interactions.list())?.find((entry) => same_reference(entry.reference, input.reference));
      if (!agent || !item?.can_respond || item.interaction.status !== "pending") throw new Error("Original Interaction is no longer pending");
      const request = item.interaction.request;
      const questions = (request.payload as { /** 公开问题形式。 */ questions?: { /** 问题形式。 */ type?: string }[] })?.questions;
      const public_question = request.type === "question" && Array.isArray(questions) && questions.length > 0
        && questions.every((question) => ["text", "single_select", "multi_select"].includes(question.type ?? ""));
      const approval = request.type === "approval" && managed && actor.identity.channel === "telegram";
      if (!(public_question && (managed || source)) && !approval) throw new Error("Current actor cannot respond to this Interaction");
      if (input.response.type !== request.type || !input.request_snapshot || input.request_snapshot !== JSON.stringify(request)) throw new Error("Presented Interaction changed; reopen the original request");
      if (approval) {
        const decision = (input.response.payload as { /** 人工决定。 */ decision?: string })?.decision;
        if (!["approved", "denied"].includes(decision ?? "") || input.response.outcome !== (decision === "approved" ? "resolved" : "denied")) throw new Error("Explicit single approval or denial required");
        // 重新生成同一完整展示，拒绝借旧快照提交不能完整展示的操作。
        const recipient = { ...actor.identity, principal_id: actor.principal_id };
        if (!approval_presentation(agent, input.reference, request)) throw new Error("Full operation requires the trusted host interface");
        if (!this.authorized(snapshot, recipient, input.agent_id)) throw new Error("Management authorization revoked");
      }
      const audit = { agent_id: input.agent_id, reference: input.reference, principal_id: actor.principal_id,
        channel: actor.identity.channel, issuer: actor.identity.issuer, subject_id: actor.identity.subject_id,
        event_id: input.event_id, decision: input.response.type === "approval" ? (input.response.payload as { /** 人工决定。 */ decision?: string }).decision : "answered", at: Date.now() };
      await this.files.append_file("responses.jsonl", JSON.stringify({ ...audit, result: "submitted" }) + "\n");
      try {
        const result = await agent.interactions.respond({ reference: input.reference, response: input.response, expected_request: input.request_snapshot });
        await this.files.append_file("responses.jsonl", JSON.stringify({ ...audit, result: "committed" }) + "\n");
        return result;
      } catch (error) {
        await this.files.append_file("responses.jsonl", JSON.stringify({ ...audit, result: "unconfirmed" }) + "\n");
        throw error;
      }
    });
  }

  private authorized(snapshot: PowerInteractionManagementSnapshot, recipient: PowerInteractionRecipient, agent_id: string): boolean {
    return recipient.channel === "telegram" && recipient.chat_type === "private" && !recipient.thread_id
      && snapshot.grants.some((grant) => grant.principal_id === recipient.principal_id && grant.channel === recipient.channel
        && grant.issuer === recipient.issuer && grant.subject_id === recipient.subject_id && grant.chat_id === recipient.chat_id && grant.agent_ids.includes(agent_id));
  }

  private async read(): Promise<PowerInteractionManagementSnapshot> {
    if (!await this.files.path_exists("management.json")) return { recipients: [], grants: [] };
    const snapshot = JSON.parse((await this.files.read_file("management.json")).toString()) as PowerInteractionManagementSnapshot;
    if (!Array.isArray(snapshot.recipients) || !Array.isArray(snapshot.grants)) throw new Error("Invalid Interaction management storage");
    return snapshot;
  }

  private async save(snapshot: PowerInteractionManagementSnapshot): Promise<void> {
    await this.files.write_file_atomically("management.json", JSON.stringify(snapshot));
  }

  private serial<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.chain.then(operation);
    this.chain = next.catch(() => undefined);
    return next;
  }
}

/** 引用始终包含 Session 分区、Session、Turn 和 Interaction。 */
function same_reference(left: AgentInteractionReference, right: PowerInteractionReference): boolean {
  return left.session_type === right.session_type && left.session_id === right.session_id
    && left.turn_id === right.turn_id && left.interaction_id === right.interaction_id;
}
