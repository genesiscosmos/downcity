/**
 * City 持有 Connector 不可伪造对象能力和原 Session 的最终访问控制。
 * Messenger 提供串行授权快照与审计端口；核心不拥有或持久化通道管理数据。
 * 原 Session 持有唯一请求状态；此模块不保存待处理请求或答案，审计仅保存引用与决定。
 */
import { randomUUID as random_uuid } from "node:crypto";
import { approval_presentation } from "./CityInteractionPresentation.js";
import type { Agent, AgentInteractionReference } from "@downcity/agent";
import type { PowerInteractionReference, PowerInteractionResponse } from "@/power/types/PowerInteraction.js";
import type { PowerInteractionActor, PowerInteractionIdentity, PowerInteractionManagementAuthority, PowerInteractionManagementHost, PowerInteractionManagementSnapshot, PowerInteractionPresentation, PowerInteractionRecipient } from "@/power/types/PowerInteractionManagement.js";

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

/** 宿主身份能力与最终响应校验；状态和提交顺序由 Messenger 持有。 */
export class CityInteractionManagement {
  private actors = new WeakMap<PowerInteractionActor, ActorRecord>();
  private authority?: PowerInteractionManagementAuthority;

  constructor(private readonly get_agent: (agent_id: string) => Agent | null | undefined) {}

  /** 仅 City 的 Messenger 生命周期入口可注册；释放后旧对象能力立即失效。 */
  register(authority: PowerInteractionManagementAuthority): () => void {
    if (this.authority) throw new Error("Messenger management authority is already registered");
    this.authority = authority;
    return () => { if (this.authority === authority) { this.authority = undefined; this.actors = new WeakMap(); } };
  }

  private require_authority(): PowerInteractionManagementAuthority {
    if (!this.authority) throw new Error("Messenger management is unavailable");
    return this.authority;
  }

  /** 生命周期只有 Messenger 可以装配此入口；模型不持有它。 */
  host(): PowerInteractionManagementHost {
    return {
      register_interaction_management: authority => this.register(authority),
      create_interaction_actor: (input) => this.create_actor(input),
      interaction_management_snapshot: () => this.snapshot(),
      present_agent_interaction: (input) => this.present(input),
    };
  }

  /** 读取 Messenger 当前持久事实；未注册或损坏时拒绝继续授权。 */
  async snapshot(): Promise<PowerInteractionManagementSnapshot> {
    return await this.require_authority().snapshot();
  }

  /** 身份只取 Connector 的认证事件；私聊观测不会自动生成管理授权。 */
  private async create_actor(input: Parameters<PowerInteractionManagementHost["create_interaction_actor"]>[0]): Promise<PowerInteractionActor> {
    const identity = structuredClone(input.identity);
    if (!input.principal_id || !identity.issuer || !identity.subject_id || !identity.chat_id) throw new Error("Missing authenticated platform identity");
    const actor = Object.freeze({ token: random_uuid() });
    this.actors.set(actor, { identity, principal_id: input.principal_id, source: structuredClone(input.source), expires_at: Date.now() + 5 * 60_000 });
    if (identity.channel === "telegram" && identity.chat_type === "private" && identity.chat_id === identity.subject_id && !identity.thread_id) {
      await this.require_authority().observe_recipient({ ...identity, principal_id: input.principal_id });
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

  /** 最终授权在 Messenger 串行链内由 City 重查，原 Session 再核验 Turn、waiter 与精确快照。 */
  async respond(input: PowerInteractionResponse): Promise<unknown> {
    return await this.require_authority().with_management(async (snapshot) => {
      const actor = input.actor && this.actors.get(input.actor);
      if (!actor || actor.expires_at < Date.now()) throw new Error("Authenticated Connector actor required");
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
      await this.require_authority().audit_response(JSON.parse(JSON.stringify({ ...audit, result: "submitted" })));
      try {
        const result = await agent.interactions.respond({ reference: input.reference, response: input.response, expected_request: input.request_snapshot });
        await this.require_authority().audit_response(JSON.parse(JSON.stringify({ ...audit, result: "committed" })));
        return result;
      } catch (error) {
        await this.require_authority().audit_response(JSON.parse(JSON.stringify({ ...audit, result: "unconfirmed" })));
        throw error;
      }
    });
  }

  private authorized(snapshot: PowerInteractionManagementSnapshot, recipient: PowerInteractionRecipient, agent_id: string): boolean {
    return recipient.channel === "telegram" && recipient.chat_type === "private" && !recipient.thread_id
      && snapshot.grants.some((grant) => grant.principal_id === recipient.principal_id && grant.channel === recipient.channel
        && grant.issuer === recipient.issuer && grant.subject_id === recipient.subject_id && grant.chat_id === recipient.chat_id && grant.agent_ids.includes(agent_id));
  }
}

/** 引用始终包含 Session 分区、Session、Turn 和 Interaction。 */
function same_reference(left: AgentInteractionReference, right: PowerInteractionReference): boolean {
  return left.session_type === right.session_type && left.session_id === right.session_id
    && left.turn_id === right.turn_id && left.interaction_id === right.interaction_id;
}
