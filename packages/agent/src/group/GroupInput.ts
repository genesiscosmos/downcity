/** 群输入的公开内容白名单、调度摘要和可见资源投递。 */
import { createHash } from "node:crypto";
import type { SessionModelUserContent } from "@downcity/type";
import type { GroupMessage } from "@/types/group/Group.js";
import type { GroupSessionDataStore } from "@/types/group/GroupSessionStore.js";

const tags = new Set(["agent_mention", "reference", "session-reference", "file-reference", "local-file-reference", "task_result"]);

/** 只选取公开字段，排除内部控制 Part 和执行身份。 */
function group_part(part: SessionModelUserContent): SessionModelUserContent {
  if (part.type === "text" && typeof part.text === "string") return { type: "text", text: part.text };
  if (part.type === "context" && tags.has(part.tag) && typeof part.context === "string" && part.context.trim()) {
    return { type: "context", tag: part.tag, context: part.context };
  }
  if (part.type === "file" && typeof part.url === "string" && typeof part.media_type === "string"
    && /^[\w.+-]+\/[\w.+-]+$/.test(part.media_type) && (part.filename === undefined || typeof part.filename === "string")) {
    return { type: "file", media_type: part.media_type, filename: part.filename || "attachment", url: part.url };
  }
  throw new Error("Invalid group content");
}

/** 重试指纹覆盖附件字节、引用及原始顺序。 */
export function group_input(query: string | readonly SessionModelUserContent[]) {
  if (typeof query === "string") return { text: query.trim() };
  if (!Array.isArray(query)) throw new Error("Invalid group query");
  const parts = query.map(group_part);
  const text = parts.map(part => {
    if (part.type === "text") return part.text;
    if (part.type === "context") return part.tag === "agent_mention" ? "" : ` [${part.tag}] `;
    if (!part.url.startsWith("data:")) throw new Error("Group uploads require inline file data");
    return ` [${part.filename}: ${part.media_type}] `;
  }).join("").trim();
  return { text, parts, input_digest: createHash("sha256").update(JSON.stringify(parts)).digest("hex") };
}

/** 每次从原始顺序生成相同的公开 Part 身份。 */
export function group_user_parts(id: string, parts: readonly SessionModelUserContent[]) {
  return parts.map((part, i) => ({ ...group_part(part), sequence: i + 1, part_id: `${id}:part:${i + 1}` }));
}

/** 用户批次投递当前资源，自动交接只补充最近可见的用户请求。 */
export async function member_query(text: string, visible: readonly GroupMessage[], pending: readonly GroupMessage[], store: GroupSessionDataStore) {
  const requests = pending.filter(item => item.sender_type === "user");
  if (!requests.length) {
    const latest = visible.filter(item => item.sender_type === "user").at(-1);
    if (latest) requests.push(latest);
  }
  const parts: SessionModelUserContent[] = [{ type: "text", text }];
  for (const { body } of requests) {
    if (body?.role !== "user") continue;
    for (const part of body.parts) {
      if (part.type === "context" && part.tag !== "agent_mention") parts.push(group_part(part));
      if (part.type === "file") {
        if (!store.read_attachment) throw new Error("Group attachments unavailable");
        parts.push({ type: "file", filename: part.filename, media_type: part.media_type, url: await store.read_attachment(part) });
      }
    }
  }
  return parts.length === 1 ? text : parts;
}
