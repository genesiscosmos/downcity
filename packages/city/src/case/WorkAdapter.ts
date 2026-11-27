/**
 * Case 与既有普通 Work 的桥接。没有新的执行循环；每次自动调用先对账再接收。
 * 完成 callback 只提交可信终态，公开报告必须由主体显式发布。
 * 不确定接收只保留/核对；从不自动恢复模型、工具或外部副作用。
 */
import { is_session_prompt_not_accepted_error, SessionBusyError, type SessionCallbacks, type SessionCallbackInput } from "@downcity/agent";
import type { ToolCallContext } from "@downcity/type";
import type { CaseParticipant } from "./types/Case.js";
import type { CaseDelivery as Delivery } from "./types/CaseDelivery.js";
import type { CaseWorkAccess } from "./types/CaseWorkAccess.js";
import type { ParticipationPolicy } from "./types/ParticipationPolicy.js";
import { CaseCore } from "./CaseCore.js";
import { CaseDelivery } from "./CaseDelivery.js";
import { identity } from "./CaseRepository.js";

/** 固定名称由 Agent 构造时注册，恢复执行前必须已存在。 */
export const case_work_callback_name = "case_work_completed";

/** 适配器仅持有在途接收；共享持久性由 CaseStore 与 Agent DB 承担。 */
export class WorkAdapter {
  /** 在途请求用于暂停/关闭结算，不作为幂等事实源。 */
  private readonly inflight = new Map<string, { /** 精确 Case。 */ session_id: string; /** 接收取消。 */ controller: AbortController; /** 结算 Promise。 */ settled: Promise<void> }>();
  private closing = false;
  constructor(private readonly core: CaseCore, private readonly delivery: CaseDelivery, private readonly access: CaseWorkAccess) {}

  /** 必须在 new Agent 时合并；闭包绑定真实 Agent ID，模型不能自选回传目标。 */
  callbacks(agent_id: string, changed: () => void): SessionCallbacks {
    return { [case_work_callback_name]: async (input, context) => {
      await this.receive_callback(agent_id, input, context);
      changed();
    } };
  }

  /** 恢复两步绑定，重复始终由 Agent DB creation_key 选同一个普通 Work。 */
  async bind(workspace_id: string, session_id: string, member: CaseParticipant): Promise<void> {
    if (member.kind !== "agent" || member.state !== "binding_pending") return;
    if (this.closing) throw new Error("case_runtime_closed");
    const agent = this.access.get_agent(member.actor_id);
    if (!agent) throw new Error("case_agent_unavailable");
    const workspace = await this.access.enter_workspace(agent.id, workspace_id);
    if (this.closing) throw new Error("case_runtime_closed");
    const work = await agent.sessions.ensure_session({ creation_key: `case:${session_id}:${member.participant_id}:${member.generation}`, workspace });
    if (work.agent_id !== member.actor_id || work.type !== "work" || work.kind !== "work" || work.workspace_id !== workspace_id) throw new Error("case_binding_invalid");
    if (this.closing) throw new Error("case_runtime_closed");
    this.core.bind(workspace_id, session_id, member.participant_id, member.revision, member.generation, work.id);
  }

  /** 领取和发送过程被当前运行时串行保护，真正恢复凭持久租约与 canonical 对账。 */
  async handle(delivery_id: string, policy: ParticipationPolicy): Promise<void> {
    if (this.closing || this.inflight.has(delivery_id)) return;
    const lease = this.delivery.claim(delivery_id, policy);
    if (!lease) return;
    const controller = new AbortController();
    const settled = this.send(lease, controller.signal);
    this.inflight.set(delivery_id, { session_id: lease.session_id, controller, settled });
    try { await settled; }
    finally { this.inflight.delete(delivery_id); }
  }

  /** 先取消接收并等待结算；只暂停自动活动，不声称已停止正在运行的工具。 */
  async quiesce(session_id?: string): Promise<void> {
    const running = [...this.inflight.values()].filter(item => !session_id || item.session_id === session_id);
    for (const item of running) item.controller.abort(new Error("case_automatic_activity_paused"));
    await Promise.allSettled(running.map(item => item.settled));
  }

  /** City 退出先关闭新输入，再等待所有接收结算；Agent 完成回传仍可保存。 */
  async close(): Promise<void> { this.closing = true; await this.quiesce(); }

  /** 发送前对账，不把 not_found 等同未知调用已安全退出。 */
  private async send(lease: Delivery, abort_signal: AbortSignal): Promise<void> {
    // 仅记录本调用已通过 begin_send 的确切输入；保留发送前 uncertain/accepted 历史。
    let attempted_input: Delivery | undefined;
    try {
      const input = this.delivery.freeze(lease.delivery_id, lease.fence);
      if (!input.work_id || !input.request_id || !input.query) throw new Error("case_binding_pending");
      const agent_id = input.participant_id.slice("agent:".length);
      if (!input.participant_id.startsWith("agent:")) throw new Error("case_human_inbox");
      const agent = this.access.get_agent(agent_id);
      if (!agent) throw new Error("case_agent_unavailable");
      const workspace_id = this.core.store.transaction(tx => identity(tx, input.session_id).workspace_id);
      const workspace = await this.access.enter_workspace(agent_id, workspace_id);
      const work = await agent.sessions.get(input.work_id, "work", { workspace });
      abort_signal.throwIfAborted();
      if (await this.reconcile(input)) return;
      if (input.uncertain || input.status === "accepted" || input.turn_id || input.execution_status) {
        this.delivery.update(input.delivery_id, input.fence, { status: "held", reason: "unknown_acceptance", uncertain: true }); return;
      }
      const status = await work.status();
      if (status.live_execution || status.occupied_by) {
        this.delivery.update(input.delivery_id, input.fence, { status: "held", reason: "work_busy", next_attempt_at: Date.now() + 1000 }); return;
      }
      abort_signal.throwIfAborted();
      this.delivery.begin_send(input.delivery_id, input.fence);
      attempted_input = input;
      // 每份收件使用不同 runtime 对象，接收竞争不能把新材料注入别人的活动 Turn。
      const handle = await work.prompt({ actor: { kind: "runtime", namespace: "case", object_id: input.delivery_id },
        request_id: input.request_id, query: input.query, abort_signal,
        callback: { name: case_work_callback_name, data: { delivery_id: input.delivery_id } },
      }, { resume_interrupted: false });
      if (!this.delivery.read(input.delivery_id)?.result_record_id) this.delivery.update(input.delivery_id, input.fence,
        { status: "accepted", reason: "canonical_accepted", turn_id: handle.id, uncertain: false });
    } catch (error) {
      let canonical_not_found = false;
      if (attempted_input) {
        // 一次本地拒绝不否定同键历史。先查真实 canonical；查询失败也保持未知。
        try { if (await this.reconcile(attempted_input)) return; canonical_not_found = true; }
        catch { /* 无法核对时不能清除 begin_send 的不确定标记。 */ }
      }
      const current = this.delivery.read(lease.delivery_id);
      if (!current || current.result_record_id || current.fence !== lease.fence) return;
      const fresh_attempt = attempted_input && canonical_not_found && !attempted_input.uncertain
        && !attempted_input.turn_id && !attempted_input.execution_status && attempted_input.status !== "accepted"
        && current.status === "sending" && !current.turn_id && !current.execution_status
        && current.work_id === attempted_input.work_id && current.request_id === attempted_input.request_id
        && current.generation === attempted_input.generation && current.case_generation === attempted_input.case_generation
        && current.session_id === attempted_input.session_id && current.attempts === attempted_input.attempts
        && current.record_id === attempted_input.record_id && current.participant_id === attempted_input.participant_id
        && current.input_digest === attempted_input.input_digest && current.query === attempted_input.query;
      const not_accepted = fresh_attempt && is_session_prompt_not_accepted_error(error)
        && error.session_id === current.work_id && error.request_id === current.request_id;
      const busy = fresh_attempt && error instanceof SessionBusyError && error.session_id === current.work_id;
      const uncertain = current.uncertain || current.status === "accepted" || Boolean(current.turn_id || current.execution_status)
        || lease.uncertain || lease.status === "accepted" || Boolean(lease.turn_id || lease.execution_status);
      // pre-submit 拒绝停止自动投递；预算/人工守卫需 Human 合法 release 后重新安排。
      // 普通 code/name、序列化载荷及无法对账的异常一律不能解除 uncertain。
      try { this.delivery.update(lease.delivery_id, lease.fence, { status: "held",
        reason: not_accepted ? "prompt_not_accepted" : busy ? "work_busy" : uncertain ? "unknown_acceptance" : "receiver_unavailable",
        uncertain: not_accepted || busy ? false : uncertain, next_attempt_at: not_accepted ? 0 : Date.now() + 1000 }); }
      catch (fence_error) { if (!(fence_error instanceof Error) || fence_error.message !== "case_delivery_fence_stale") throw fence_error; }
    }
  }

  /** canonical 接收/完成/中断始终优先；not_found 仅表示本次查询未查到，不是无副作用证明。 */
  private async reconcile(input: Delivery): Promise<boolean> {
    const agent = this.access.get_agent(input.participant_id.slice("agent:".length));
    if (!agent || !input.work_id || !input.request_id) throw new Error("case_result_source_unavailable");
    const state = await agent.sessions.read_execution_state(input.work_id, "work", { request_id: input.request_id });
    if (state.status === "completed") { await this.receive_result(input, state.turn_id!); return true; }
    if (state.status === "interrupted") {
      this.delivery.update(input.delivery_id, input.fence, { status: "held", reason: "review_required", turn_id: state.turn_id, execution_status: "interrupted", uncertain: true }); return true;
    }
    if (state.status === "running") {
      this.delivery.update(input.delivery_id, input.fence, { status: "accepted", reason: "canonical_running", turn_id: state.turn_id, uncertain: false }); return true;
    }
    if (state.status !== "not_found") throw new Error("case_canonical_state_unknown");
    return false;
  }

  /** callback 路由仅接受真实登记 Work 的真实请求；input.data 只是定位提示。 */
  private async receive_callback(agent_id: string, input: SessionCallbackInput, context: ToolCallContext): Promise<void> {
    const data = input.data;
    if (!data || typeof data !== "object" || Array.isArray(data) || typeof data.delivery_id !== "string") throw new Error("case_callback_invalid");
    const value = this.delivery.read(data.delivery_id);
    if (!value || context.agent_id !== agent_id || value.participant_id !== `agent:${agent_id}` || value.work_id !== context.session_id
      || value.request_id !== input.request_id || context.session_type !== "work") throw new Error("case_callback_source_denied");
    await this.receive_result(value, input.result.turn_id);
  }

  /** callback 与主动对账共用同一原始完成日志；事实和收件终态同事务提交。 */
  private async receive_result(value: Delivery, turn_id: string): Promise<void> {
    const agent_id = value.participant_id.slice("agent:".length);
    const agent = this.access.get_agent(agent_id);
    if (!agent || !value.request_id || !value.work_id) throw new Error("case_result_source_unavailable");
    const state = await agent.sessions.read_execution_state(value.work_id, "work", { request_id: value.request_id });
    if (state.status !== "completed" || state.turn_id !== turn_id || !state.completion_status) throw new Error("case_completion_not_canonical");
    this.core.store.transaction(tx => {
      const workspace_id = identity(tx, value.session_id).workspace_id;
      const receipt = this.core.execution(workspace_id, value.session_id, { delivery_id: value.delivery_id, agent_id, work_id: value.work_id!, turn_id,
        status: state.completion_status!, ...(state.recovery_required ? { recovery_required: true } : {}) });
      this.delivery.complete(tx, value.delivery_id, turn_id, state.completion_status!, receipt.record_id, state.recovery_required);
    });
  }
}
