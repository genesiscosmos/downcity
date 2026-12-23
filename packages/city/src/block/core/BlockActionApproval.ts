/**
 * Block Action 的审批执行面。
 *
 * 关键点（中文）
 * - `access` 只描述读写代价，是否真的停下来问由 `BlockAction.approval` 决定。
 * - 审批走调用方注入的 `interactions.approval`，动作实现不读取审批模式，也不自己发起交互。
 * - 所有入口都提供交互端口：无 Session 的入口由 `BlockCall` 注入拒绝式实现，而它不提供
 *   `approval`，因此「无人在场」不需要单独分支：缺少审批端口时一律明确失败，不静默放行。
 * - 正式视图使用宿主独立审批；模型审批必须归属到真实的工具调用；缺失 `tool_call_id` 时不放行，也不生成 pending Interaction。
 */

import type { BlockActionResult } from "@/block/index.js";
import type { BlockCallSite } from "@/block/index.js";
import type { JsonValue, SessionApprovalRequestInput } from "@downcity/type";
import { redact_public_value } from "./BlockPrivateValues.js";

/** 只有宿主构造的计划执行器可推迟审批，不能由 Worker 源码或返回值声明。 */
const planned = new WeakSet<object>();
export function bind_plan_approval(execute: object) { planned.add(execute); }
export function requires_plan_approval(execute: object) { return planned.has(execute); }

/** 一次拒绝审批的稳定结果；放行时返回 undefined。 */
export type BlockActionApprovalDenial = BlockActionResult<JsonValue>;

/** 构造拒绝结果；`success: false` 且错误文本同时进入 `error` 与 `message`。 */
function denial(message: string): BlockActionApprovalDenial {
  return { success: false, error: message, message };
}

/**
 * 为一次声明了 `approval` 的 Action 调用请求审批。
 *
 * 关键点（中文）
 * - 返回 `undefined` 表示放行，调用方继续执行。
 * - 返回结果表示拒绝，调用方直接把它当作本次 Action 的最终结果。
 */
export async function request_block_action_approval(input: {
  /** 当前 Block 稳定名称，即模型侧工具名。 */
  readonly block_name: string;
  /** 当前 Action 稳定名称。 */
  readonly action_name: string;
  /** Action 说明，作为审批展示文本。 */
  readonly description?: string;
  /** 已通过 schema 校验的真实调用输入。 */
  readonly payload: JsonValue;
  /** 要求本次由用户决定，不采用会话的自动批准模式。 */
  readonly require_user?: boolean;
  /** 本次调用的来源身份。 */
  readonly site: BlockCallSite;
}): Promise<BlockActionApprovalDenial | undefined> {
  const action_label = `${input.block_name}.${input.action_name}`;
  // 消息点击不属于模型 Tool Part，不能复用当时的自动审批或向已结束的 Turn 追加交互。
  if (input.site.confirm_view_action) {
    try {
      const approved = await input.site.confirm_view_action({
        block: input.block_name, action: input.action_name,
        input: redact_public_value(input.payload, input.site.interactions),
      });
      if (approved === true && !input.site.abort_signal?.aborted) return;
    } catch { /* 宿主关闭或无法确认时按拒绝处理。 */ }
    return denial(`Block action "${action_label}" was not approved.`);
  }
  // 拒绝式交互端口只有 request、没有 approval，因此这里同时覆盖「无 Session 入口」
  // 与「入口未接入审批」两种情况。
  const approval = input.site.interactions?.approval;
  if (!approval) {
    return denial(
      `Block action "${action_label}" requires approval, but this call provides no approval port.`,
    );
  }
  // 审批归属到真实 Tool Part，因此不能用一个本地合成的标识顶替。
  const tool_call_id = String(input.site.tool_call_id || "").trim();
  if (!tool_call_id || !input.site.turn_id?.trim()) {
    return denial(
      `Block action "${action_label}" requires approval, but this call has no Turn/Tool Call identity.`,
    );
  }

  let approved = false;
  const signal = input.site.abort_signal;
  let on_abort: (() => void) | undefined;
  try {
    signal?.throwIfAborted();
    const cancelled = new Promise<never>((_resolve, reject) => {
      on_abort = () => reject(new Error("Block action cancelled while awaiting approval"));
      signal?.addEventListener("abort", on_abort, { once: true });
    });
    const decision = await Promise.race([approval.request(redact_public_value<SessionApprovalRequestInput>({
      require_user: input.require_user,
      turn_id: input.site.turn_id ?? "",
      tool_call_id,
      tool_name: action_label,
      source_type: "tool",
      ...(input.description ? { description: input.description } : {}),
      payload: { operation: "tool", validated_input: input.payload },
    }, input.site.interactions)), cancelled]);
    signal?.throwIfAborted();
    approved = decision.approved && (!input.require_user || !decision.auto_approved);
  } catch (error) {
    // 交互端口在无人在场或上游失败时会抛错，统一收敛为明确的未获批准。
    return denial(
      `Block action "${action_label}" was not approved: ${
        redact_public_value(error instanceof Error ? error.message : String(error), input.site.interactions)
      }`,
    );
  } finally {
    if (on_abort) signal?.removeEventListener("abort", on_abort);
  }

  if (!approved) {
    return denial(`Block action "${action_label}" was not approved by the user.`);
  }
  return undefined;
}
