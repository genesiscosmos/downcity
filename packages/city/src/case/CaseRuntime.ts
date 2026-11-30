/**
 * Case 本地运行时装配与生命周期。显式持久 Store 是启用条件；构造不启动服务或模型。
 * resume 由宿主在 Agent callback 注册、恢复就绪后调用；close 先结算接收，再由 City 释放 Agent 和 DB。
 */
import type { SessionCallbacks } from "@downcity/agent";
import type { CaseActor, CaseIdentity, CaseSummary } from "./types/Case.js";
import type { CaseStore } from "./types/CaseStore.js";
import type { CaseWorkAccess } from "./types/CaseWorkAccess.js";
import type { ParticipationPolicy } from "./types/ParticipationPolicy.js";
import { default_participation_policy } from "./ParticipationPolicy.js";
import { CaseCore } from "./CaseCore.js";
import { CaseDelivery } from "./CaseDelivery.js";
import { WorkAdapter } from "./WorkAdapter.js";
import { CaseSession } from "./CaseSession.js";
import { authorize, decode, identity, participants } from "./CaseRepository.js";

/** 单 City Case 的运行时，策略可被替换或完全关闭。 */
export class CaseRuntime {
  readonly core: CaseCore;
  readonly delivery: CaseDelivery;
  private readonly adapter: WorkAdapter;
  private policy: ParticipationPolicy | null = default_participation_policy;
  private timer?: ReturnType<typeof setInterval>;
  private running?: Promise<void>;
  private closed = false;
  private enabled = false;
  private requested = false;
  private last_error?: string;

  constructor(store: CaseStore, access: CaseWorkAccess) {
    this.core = new CaseCore(store);
    this.delivery = new CaseDelivery(store);
    this.adapter = new WorkAdapter(this.core, this.delivery, access);
  }

  /** 应用命令的接收门禁；可信完成事实仍可在 Agent 关闭结算前回传。 */
  assert_open(): void { if (this.closed) throw new Error("case_runtime_closed"); }

  /** 稳定回调必须在 Agent 构造时注册，不动态修改 Agent。 */
  callbacks(agent_id: string, existing: SessionCallbacks = {}): SessionCallbacks {
    const callbacks = this.adapter.callbacks(agent_id, () => this.notify());
    for (const name of Object.keys(callbacks)) if (Object.hasOwn(existing, name)) throw new Error("case_callback_name_conflict");
    return { ...existing, ...callbacks };
  }

  /** 本地主体绑定入口；调用者应为可信宿主，不能直接接受网络/模型传来的 author。 */
  session(workspace_id: string, session_id: string, actor: CaseActor): CaseSession {
    this.core.store.transaction(tx => { identity(tx, session_id, workspace_id); authorize(tx, session_id, actor); });
    return new CaseSession(this, workspace_id, session_id, structuredClone(actor));
  }

  /** 同事务列出当前主体有权读取的 Case 及参与 Agent，不读取共享历史或材料正文。 */
  list(workspace_id: string, actor: CaseActor): CaseSummary[] {
    return this.core.store.transaction(tx => tx.all("SELECT data FROM case_sessions WHERE workspace_id = ? ORDER BY session_id", workspace_id)
      .map(row => decode<CaseIdentity>(row)!).filter(item => {
        try { authorize(tx, item.session_id, actor); return true; } catch { return false; }
      }).map(item => ({ ...item, agent_ids: participants(tx, item.session_id)
        .filter(member => member.kind === "agent" && member.state !== "left")
        .map(member => member.actor_id).sort() })));
  }

  /** 参与写入后的跨库绑定第二步；失败保留 pending 供同键恢复。 */
  async bind_pending(workspace_id: string, session_id: string, strict = true): Promise<void> {
    const members = this.core.store.transaction(tx => participants(tx, session_id));
    for (const member of members) {
      try { await this.adapter.bind(workspace_id, session_id, member); }
      catch (error) {
        if (strict) throw error;
        this.last_error = `case_binding_pending: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
  }

  /** 真正 PowerContext 绑定来源必须已经是该 Case 的登记 Work。 */
  for_work(workspace_id: string, session_id: string, agent_id: string, work_id: string, turn_id?: string): CaseSession {
    return this.session(workspace_id, session_id, { kind: "agent", id: agent_id, work_id, turn_id });
  }

  /** 关闭 policy 只关闭唤醒，receive 仍正常保存。 */
  set_policy(policy: ParticipationPolicy | null): void { this.policy = policy; this.notify(); }

  /** 显式恢复本地收件维护，不监听网络或创建新的 City/产品实例。 */
  async resume(): Promise<void> {
    if (this.closed) throw new Error("case_runtime_closed");
    this.enabled = true;
    this.timer ??= setInterval(() => this.notify(), 1000);
    this.timer.unref?.();
    await this.flush();
  }

  /** commit 后的提示可丢，持久游标仍可补全；不在事务内执行 Work。 */
  notify(): void {
    if (!this.enabled || this.closed) return;
    this.requested = true;
    if (!this.running) queueMicrotask(() => {
      void this.flush().catch(error => { this.last_error = error instanceof Error ? error.message : String(error); });
    });
  }

  /** 无服务的显式维护入口；发布、恢复和隔离验证共用同一真实路径。 */
  async flush(): Promise<void> {
    if (this.closed) return;
    if (this.running) { this.requested = true; return await this.running; }
    const operation = (async () => {
      this.last_error = undefined;
      do {
        this.requested = false;
        const states = this.core.store.transaction(tx => tx.all("SELECT data FROM case_sessions ORDER BY session_id").map(row => decode<CaseIdentity>(row)!));
        for (const state of states) {
          if (this.closed) break;
          await this.bind_pending(state.workspace_id, state.session_id, false);
          while (this.delivery.receive(state.session_id) === 1000) { /* 完整续扫，不依赖瞬时提示。 */ }
          if (this.policy) for (const delivery_id of this.delivery.candidates(state.session_id)) {
            if (this.closed) break;
            await this.adapter.handle(delivery_id, this.policy);
          }
        }
      } while (this.requested && !this.closed);
    })();
    this.running = operation;
    try { await operation; }
    finally { if (this.running === operation) this.running = undefined; }
  }

  /** 暂停/撤权等待在途接收结算；它不自动 stop 已接受的真实执行。 */
  async quiesce(session_id: string): Promise<void> { await this.adapter.quiesce(session_id); }

  /** 机械健康状态，不以调度成功推导协作完成。 */
  status(): { /** 是否有持久端口。 */ durable: true; /** 自动维护启用。 */ enabled: boolean; /** 策略是否安装。 */ policy_enabled: boolean; /** 最近维护错误。 */ error?: string } {
    return { durable: true, enabled: this.enabled, policy_enabled: Boolean(this.policy), ...(this.last_error ? { error: this.last_error } : {}) };
  }

  /** City 必须在 dispose Agent、关闭 ResourceStore 和 root 租约之前调用。 */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true; this.enabled = false;
    if (this.timer) clearInterval(this.timer);
    await this.adapter.close();
    await this.running;
  }
}
