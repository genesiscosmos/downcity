/** QQ 用户与群使用不同的 OpenID 命名空间，chat_id 自带场景信息。 */
import type { MessengerContentBlock } from "../../types/MessengerContent.js";

/** QQ 整文件直传上限。 */
export const QQ_UPLOAD_LIMIT = 5 * 1024 * 1024;

/** 只允许明确标识的 QQ 地址，拒绝路径、频道和裸 QQ 号码。 */
export function qq_target(chat_id: string): string {
  const match = /^(c2c|group):([a-zA-Z0-9_-]{1,128})$/.exec(chat_id);
  if (!match) throw new Error("QQ chat_id must be c2c:<user_openid> or group:<group_openid>");
  return `/v2/${match[1] === "group" ? "groups" : "users"}/${match[2]}`;
}

/** 在入队与投递两侧使用相同的内容约束。 */
export function validate_qq_content(chat_id: string, content: MessengerContentBlock[]): void {
  qq_target(chat_id);
  for (const block of content) {
    if (block.type === "text") continue;
    if (block.type !== "image" && block.type !== "file") throw new Error("QQ supports text, image and file blocks only");
    if (/^https?:\/\//i.test(block.source)) throw new Error("QQ attachments require a local file");
  }
}
