/**
 * 群成员可见范围的持久化边界。在线更新和未加载会话共用同一规则：
 * 持续在群的成员保留原上下文，新加入者从当前消息尾开始，移除者不再绑定旧会话。
 */
import type { GroupSessionHistoryMeta } from "@/types/group/GroupSessionStore.js";

export function membership_checkpoint(
  metadata: Pick<GroupSessionHistoryMeta, "member_session_ids" | "member_visible_from">,
  old_ids: readonly string[],
  next_ids: readonly string[],
  message_count: number,
) {
  const previous = new Set(old_ids);
  const retained = new Set(next_ids.filter(id => previous.has(id) && (!metadata.member_visible_from
    || Object.hasOwn(metadata.member_visible_from, id))));
  return {
    member_visible_from: Object.fromEntries(next_ids.map(id => [id,
      retained.has(id) ? metadata.member_visible_from?.[id] ?? 0 : message_count])),
    member_session_ids: Object.fromEntries(Object.entries(metadata.member_session_ids ?? {})
      .filter(([id]) => retained.has(id))),
  };
}
