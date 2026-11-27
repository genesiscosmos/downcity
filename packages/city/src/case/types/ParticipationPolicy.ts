/**
 * 参与策略的窄只读契约。只能安排唤醒，不能写共同事实、授权或扫描游标。
 * 收件在策略执行前已持久保存；observe/defer 不表示主体读过、接受或完成。
 */
import type { CaseIdentity, CaseParticipant } from "./Case.js";
import type { CaseDelivery } from "./CaseDelivery.js";

/** 策略只能决定唤醒安排。 */
export interface ParticipationPolicy {
  /** 根据宿主预算和可用性返回机械决定，不评价共享材料质量。 */
  decide(input: {
    /** 当前 Case 自动活动状态。 */ case_state: CaseIdentity;
    /** 当前准确接收端。 */ participant: CaseParticipant;
    /** 已持久化的收件。 */ delivery: CaseDelivery;
    /** 此代次已开始/接收的自动行动数。 */ wake_count: number;
  }): { /** 是否现在唤醒。 */ action: "wake" | "defer" | "observe"; /** 公开受控原因。 */ reason: string };
}
