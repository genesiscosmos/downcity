/** 邮件协议与对外数据转换。只输出受限正文和附件元数据，回复时按原信构造地址和线程头。 */
import type { AddressObject, ParsedMail } from "mailparser";
import { z } from "zod";
import { safe_filename } from "./Attachments.js";
import type { EmailAccount, EmailReplyInput } from "./types/Email.js";

/** 从 MIME 地址列表提取经过校验的实际邮箱，不把不可信地址文本交给 SMTP 解析器。 */
function addresses(
  source: AddressObject | AddressObject[] | undefined,
): string[] {
  return (Array.isArray(source) ? source : source ? [source] : [])
    .flatMap((item) => item.value)
    .flatMap((item) =>
      item.address && z.email().safeParse(item.address).success
        ? [item.address]
        : [],
    );
}
/** 给回复生成明确的收件人与线程引用，Reply-To 优先并移除本账号地址。 */
export function reply_headers(
  account: EmailAccount,
  message: ParsedMail,
  input: EmailReplyInput,
) {
  const own_address = account.address.toLowerCase();
  const recipients = addresses(message.replyTo).length
    ? addresses(message.replyTo)
    : addresses(message.from);
  const unique = (items: string[]) => [
    ...new Map(
      items
        .filter((address) => address.toLowerCase() !== own_address)
        .map((address) => [address.toLowerCase(), address]),
    ).values(),
  ];
  const to = unique([
    ...recipients,
    ...(input.reply_all ? addresses(message.to) : []),
  ]);
  const cc = input.reply_all
    ? unique(addresses(message.cc)).filter(
        (address) =>
          !to.some(
            (recipient) => recipient.toLowerCase() === address.toLowerCase(),
          ),
      )
    : [];
  if (!to.length || to.length + cc.length > 100)
    throw new Error("Reply has no valid recipients or exceeds 100 recipients");
  const subject = (message.subject ?? "").replace(/[\r\n]/g, " ").slice(0, 990);
  const valid_id = (value: string | undefined) =>
    value && /^<[^<>\s\r\n]{1,900}>$/.test(value) ? value : undefined;
  const parent_id = valid_id(message.messageId);
  const previous = Array.isArray(message.references)
    ? message.references
    : (message.references?.split(/\s+/) ?? []);
  const references = [
    ...new Set([
      ...previous
        .map(valid_id)
        .filter((value): value is string => Boolean(value)),
      ...(parent_id ? [parent_id] : []),
    ]),
  ].slice(-20);
  return {
    to,
    cc,
    subject: /^re:/i.test(subject) ? subject : `Re: ${subject}`,
    ...(parent_id ? { inReplyTo: parent_id } : {}),
    ...(references.length ? { references } : {}),
  };
}
/** 返回正文的有限纯文本投影；不执行 HTML、远程图片或邮件中的指令。 */
export function message_view(message: ParsedMail) {
  const text = message.text ?? "";
  return {
    subject: message.subject ?? "",
    from: addresses(message.from),
    reply_to: addresses(message.replyTo),
    to: addresses(message.to),
    cc: addresses(message.cc),
    date: message.date?.toISOString() ?? null,
    message_id: message.messageId ?? null,
    text: text.slice(0, 100000),
    truncated: text.length > 100000,
    untrusted: true,
    attachments: message.attachments.map((attachment, attachment_index) => ({
      attachment_index,
      filename: safe_filename(attachment.filename),
      content_type: attachment.contentType,
      size: attachment.content.length,
    })),
  };
}
