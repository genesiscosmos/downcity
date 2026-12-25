/** 群公开消息的唯一正文构造路径。只使用公开标量，不复制私人 Session 的任何部件。 */
import { group_user_parts } from "./GroupInput.js";
import { nanoid } from "nanoid";
import type { GroupMessage, GroupMessageBody } from "@/types/group/Group.js";
import type { GroupEvent } from "@/types/group/GroupSession.js";

/** 分配公开身份，不使用成员 Session 的执行或消息 ID。 */
export function group_message_id(): string {
  return `group-message-${nanoid(12)}`;
}

/** 共享气泡和错误的正文；稳定序号只在持久化时分配。 */
function public_body(session_id: string, record: GroupMessage, revision: number, parts?: import("@downcity/type").SessionModelUserContent[]): GroupMessageBody | undefined {
  const { id: message_id, turn_id, sequence = 0, created_at, text, sender_type, failure } = record;
  const base = { session_id, message_id, turn_id, sequence, created_at, updated_at: created_at, revision };
  const part = { type: "text" as const, text, part_id: `${message_id}:text`, sequence: 1 };
  if (sender_type === "user") {
    const content = parts ?? (record.input_digest && record.body?.role === "user" ? record.body.parts : undefined);
    return { ...base, role: "user", parts: content ? group_user_parts(message_id, content) : [part] };
  }
  if (failure) return {
    ...base, role: "agent", state: "done", stable_part_sequence: 0, parts: [],
    current_error: {
      type: "error", scope: "turn", code: "group_member_failed", message: text,
      part_id: `${message_id}:error`, sequence: 1, recoverable: failure.retryable,
    },
  };
  if (sender_type !== "agent") return undefined;
  const state = sequence ? "done" : "streaming";
  return { ...base, role: "agent", state, stable_part_sequence: sequence ? 1 : 0, parts: [{ ...part, state }] };
}

/** 旧记录仅补全公开正文；系统通知仍由群独立呈现。 */
export function public_group_message(session_id: string, record: GroupMessage, revision = 1, parts?: import("@downcity/type").SessionModelUserContent[]): GroupMessage {
  const body = public_body(session_id, record, revision, parts);
  const { body: _ignored, ...envelope } = record;
  return body ? { ...envelope, body } : envelope;
}

/** 每次成员投递独占一个预览。只接收 Session 明示公开的累计正文，终态后拒绝迟到输出。 */
export class GroupReplyPreview {
  readonly id = group_message_id();
  private readonly created_at = Date.now();
  private revision = 0;
  private closed = false;
  private visible = false;
  private snapshot?: string;

  /** 一旦有明确的公开段，终态不能退回包含中间正文的混合结果。 */
  final_text(fallback: string): string {
    return (this.snapshot ?? fallback).trim();
  }

  constructor(private readonly group_id: string, private readonly session_id: string,
    private readonly agent_id: string, private readonly turn_id: string | undefined,
    private readonly emit: (event: Extract<GroupEvent, { /** 仅有预览事件。 */ type: "preview" }>) => void) {}

  /** 正文为空明确撤回；不把预览追加到历史、调度上下文或未读计数。 */
  update(text: string): void {
    if (this.closed) return;
    this.snapshot = text;
    const event = { type: "preview" as const, agent_id: this.agent_id, message_id: this.id };
    if (!text) {
      if (this.visible) this.emit(event);
      this.visible = false;
      return;
    }
    const body = public_body(this.session_id, { id: this.id, group_id: this.group_id, sender_id: this.agent_id,
      sender_type: "agent", turn_id: this.turn_id, created_at: this.created_at, text }, ++this.revision);
    if (body?.role !== "agent") return;
    this.visible = true;
    this.emit({ ...event, body: { ...body, updated_at: Date.now() } });
  }

  /** 锁定最终修订号，防止写盘期间继续接受回调。 */
  seal(): number {
    this.closed = true;
    return this.revision + 1;
  }

  /** 未收到正式消息的消费者也能移除临时行。 */
  close(): void {
    this.closed = true;
    if (this.visible) this.emit({ type: "preview", message_id: this.id, agent_id: this.agent_id });
    this.visible = false;
  }
}
