/** 将 canonical 消息转换为有界证据，保留角色和消息定位，不读取物理会话路径。 */
import { createHash } from "node:crypto";
import type { PowerContext, PowerLifecycleContext } from "@downcity/city/power";
import type { SessionTextCursor } from "@downcity/agent/session";
import type { MemoryJobSource } from "../types/MemoryJob.js";
import { capture_session_text, assert_contiguous_sources_safe } from "./MemorySourceBinding.js";
import { MEMORY_SESSION_KIND } from "../types/MemorySession.js";

/** 为内容和来源边界生成稳定幂等标识。 */
export function memory_request_hash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/** 从真实会话中读取一段明确有界的原始文本；Memory 处理 Session 不允许再次摄取。 */
export async function read_memory_sources(
  context: PowerContext,
  host: PowerLifecycleContext,
  session_id: string,
  type: string,
  max_messages: number,
): Promise<MemoryJobSource[]> {
  if (!["chat", "work"].includes(type)) throw new Error("Invalid source Session type");
  if (!Number.isInteger(max_messages) || max_messages < 1 || max_messages > 100) throw new Error("max_messages must be between 1 and 100");
  const session = await context.agent.sessions.get(session_id, type);
  if (session.kind === MEMORY_SESSION_KIND) throw new Error("Memory Session history cannot become a memory source");
  if (session.workspace_id && session.workspace_id !== context.workspace?.id) throw new Error("Source Session belongs to another Workspace");
  const sources: MemoryJobSource[] = [];
  let cursor: SessionTextCursor | undefined;
  let bytes = 0;
  let characters = 0;
  do {
    const page = await host.system.read_agent_session_text_page({
      agent_id: context.agent.id, session_id, type, workspace_id: context.workspace?.id,
      max_messages, max_bytes: 48_000, cursor,
    });
    for (const body of page.items) {
      bytes += Buffer.byteLength(body.text, "utf8");
      characters += Array.from(body.text).length;
      if (bytes > 256_000 || characters > 64_000 || sources.length >= 100) throw new Error("SOURCE_BUDGET_EXCEEDED: choose a smaller message window");
      const bound_source = capture_session_text(context.agent.id, type, session_id, body);
      sources.push({ source_id: bound_source.source_id, agent_id: context.agent.id, category: type, session_id,
        message_id: body.message_id, role: body.role, text: body.text, bound_source });
    }
    cursor = page.next_cursor;
  } while (cursor);
  if (!sources.length) throw new Error("Source Session has no readable canonical text messages");
  assert_contiguous_sources_safe(sources.map(source => source.bound_source!));
  return sources;
}
