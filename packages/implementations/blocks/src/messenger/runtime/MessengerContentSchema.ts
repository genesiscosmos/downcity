/** Messenger Action 与 Outbox 共用的结构化消息校验，正文始终按普通文本处理。 */
import { z } from "zod";

/** 附件来源可为调用方文件路径或平台支持的 HTTP(S) URL。 */
const attachment_fields = {
  source: z.string().trim().min(1),
  caption: z.string().optional(),
};

/** 内容块保留调用方顺序，拒绝不认识的字段与空白正文。 */
export const messenger_content_schema = z.array(z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string().refine(value => value.trim().length > 0, "Text must not be blank") }).strict(),
  z.object({ type: z.literal("file"), ...attachment_fields }).strict(),
  z.object({ type: z.literal("image"), ...attachment_fields }).strict(),
  z.object({ type: z.literal("voice"), ...attachment_fields }).strict(),
  z.object({ type: z.literal("audio"), ...attachment_fields }).strict(),
  z.object({ type: z.literal("video"), ...attachment_fields }).strict(),
])).min(1).max(64);

/** 外部目标不包含内部 Session 或 Agent 路由。 */
export const messenger_target_fields = {
  account_id: z.string().trim().min(1),
  chat_id: z.string().trim().min(1),
  thread_id: z.string().trim().min(1).optional(),
};
