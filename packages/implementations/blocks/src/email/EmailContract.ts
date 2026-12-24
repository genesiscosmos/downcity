/** 邮箱公开动作与 Desktop 独立请求共用的输入契约及安全错误映射。 */
import { z } from "zod";

export const account_input = z.object({ account_id: z.string().min(1).max(64) });
export const mailbox_input = account_input.extend({
  mailbox: z.string().min(1).max(1024),
});
export const identity_input = mailbox_input.extend({
  uid: z.number().int().min(1).max(4294967295),
  uid_validity: z.string().regex(/^\d+$/),
});
export const attachment_input = identity_input.extend({
  attachment_index: z.number().int().min(0).max(1000),
});
const attachment_ids = z.array(z.uuid()).max(20).optional();
const address_list = z.array(z.email()).max(100);
export const list_input = mailbox_input.extend({
  limit: z.number().int().min(1).max(100).optional(),
  cursor: z.string().max(2048).optional(),
  query: z
    .object({
      text: z.string().max(500).optional(),
      from: z.string().max(320).optional(),
      subject: z.string().max(500).optional(),
      unseen: z.boolean().optional(),
    })
    .strict()
    .optional(),
});
export const send_input = account_input.extend({
  to: address_list.min(1),
  cc: address_list.optional(),
  bcc: address_list.optional(),
  subject: z
    .string()
    .max(998)
    .regex(/^[^\r\n]*$/),
  text: z.string().max(1000000),
  attachment_ids,
});
export const reply_input = identity_input.extend({
  text: z.string().max(1000000),
  reply_all: z.boolean().optional(),
  attachment_ids,
});
export const mark_read_input = identity_input.extend({ read: z.boolean() });

/** 所有对外错误先移除服务端细节与认证值，保留业务层可纠正的身份/限制错误。 */
export function public_error(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  return /^(Mailbox UIDVALIDITY|Cursor |Message (no longer|exceeds)|Attachment |Inline attachment|Outgoing attachments|Reply |Email account|Invalid attachment)/.test(
    message,
  )
    ? message
    : "Email operation failed. Check account settings, credentials and server connectivity. SMTP failures may have an uncertain delivery outcome; do not retry automatically.";
}
