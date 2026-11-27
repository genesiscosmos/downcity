/**
 * 绑定真实主体的 Case 应用入口。对象属于 Workspace，模型只能通过已登记 Work 的 Power 取得。
 * 此 facade 不提供任意作者、授权 profile、回传目标或其他 Agent 的 Session 控制。
 */
import type { CaseRuntime } from "./CaseRuntime.js";
import type { CaseActor } from "./types/Case.js";
import type { CaseCallInput, CaseCallOptions, CasePublishInput } from "./types/CaseCall.js";
import { case_command } from "./CaseCall.js";
import type { CaseCore } from "./CaseCore.js";

/** 一个主体对共享 Case 的应用视图，不持有模型/执行器。 */
export class CaseSession {
  readonly type = "case" as const;
  constructor(private readonly runtime: CaseRuntime, readonly workspace_id: string, readonly id: string, private readonly actor: CaseActor) {}

  /** 同事务快照和重连起点。 */
  snapshot() { return this.runtime.core.snapshot(this.workspace_id, this.id, this.actor); }
  /** 从 snapshot.cursor 之后 keyset 续读，不依赖进程内 watch 事件。 */
  watch(after: number, limit = 100) { return this.runtime.core.watch(this.workspace_id, this.id, this.actor, after, limit); }
  /** 精确读取不可变文本版本。 */
  read_version(version_id: string) { return this.runtime.core.read_version(this.workspace_id, this.id, this.actor, version_id); }
  /** 主体显式公开表达/文本材料。 */
  publish(input: CasePublishInput, options?: CaseCallOptions) { this.runtime.assert_open(); const receipt = this.runtime.core.publish(this.workspace_id, this.id, this.actor, case_command(input, options)); this.runtime.notify(); return receipt; }
  /** 创建命名位置。 */
  create_place(input: CaseCallInput<Parameters<CaseCore["create_place"]>[3]>, options?: CaseCallOptions) { this.runtime.assert_open(); const receipt = this.runtime.core.create_place(this.workspace_id, this.id, this.actor, case_command(input, options)); this.runtime.notify(); return receipt; }
  /** 条件撤回 current，历史保留。 */
  withdraw(input: CaseCallInput<Parameters<CaseCore["withdraw"]>[3]>, options?: CaseCallOptions) { this.runtime.assert_open(); const receipt = this.runtime.core.withdraw(this.workspace_id, this.id, this.actor, case_command(input, options)); this.runtime.notify(); return receipt; }
  /** 修改自己的机械观察。 */
  observe(input: CaseCallInput<Parameters<CaseCore["observe"]>[3]>, options?: CaseCallOptions) { this.runtime.assert_open(); const receipt = this.runtime.core.observe(this.workspace_id, this.id, this.actor, case_command(input, options)); this.runtime.notify(); return receipt; }
  /** Human 管理参与与授权；绑定失败保留 pending，不制造第二个 Work。 */
  async participate(input: CaseCallInput<Parameters<CaseCore["participate"]>[3]>, options?: CaseCallOptions) {
    this.runtime.assert_open();
    const receipt = this.runtime.core.participate(this.workspace_id, this.id, this.actor, case_command(input, options));
    await this.runtime.quiesce(this.id);
    await this.runtime.bind_pending(this.workspace_id, this.id);
    this.runtime.notify(); return receipt;
  }
  /** 暂停/归档只关闭新的自动活动，等待在途接收结算。 */
  async configure(input: CaseCallInput<Parameters<CaseCore["configure"]>[3]>, options?: CaseCallOptions) {
    this.runtime.assert_open();
    const receipt = this.runtime.core.configure(this.workspace_id, this.id, this.actor, case_command(input, options));
    await this.runtime.quiesce(this.id); this.runtime.notify(); return receipt;
  }
  /** Human 显式释放确定未接收的收件，保留原冻结材料，不允许未知执行重放。 */
  release(delivery_id: string, expected_fence: number): void {
    this.runtime.assert_open();
    this.runtime.delivery.release(this.workspace_id, this.id, this.actor, delivery_id, expected_fence); this.runtime.notify();
  }
  /** 投递与执行投影，不会被当成主体承诺。 */
  inbox() { return this.runtime.delivery.inbox(this.workspace_id, this.id, this.actor); }
}
