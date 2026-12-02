/** Agent scope 中未完成委派与完成通知的只读引用投影；不恢复投递或创建文件。 */
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import type { SessionCompletionRecord } from "../../types/agent/SessionCompletion.js";
import path from "node:path";

import type { AgentPendingReference } from "../../types/agent/AgentLifecycleReference.js";
import { read_agent_lifecycle_header, lifecycle_record_key } from "./AgentLifecycleHeaderReader.js";
import type { AgentLifecycleHeader } from "../../types/agent/AgentLifecycleHeader.js";
export type { AgentPendingReference } from "../../types/agent/AgentLifecycleReference.js";

/** 覆盖尚未创建 Session 的准备期委派以及 canonical 完成后的待投递回调。 */
export async function read_agent_pending_references(storage_root_path: string, agent_id: string): Promise<AgentPendingReference[]> {
  const result: AgentPendingReference[] = [];
  for (const kind of ["delegation", "completion"] as const) {
    const directory = path.join(storage_root_path, kind === "delegation" ? "delegations" : "completions");
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch((error: unknown) => {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
      throw error;
    });
    for (const entry of entries) {
      if (!entry.isFile() || !/^[a-f0-9]{64}\.json$/u.test(entry.name)) continue;
      const header = await read_agent_lifecycle_header(path.join(directory, entry.name), kind);
      const expected_key = kind === "completion" ? lifecycle_record_key(header.record_id) : header.record_id;
      if (entry.name !== `${expected_key}.json`) throw new Error("lifecycle_header_identity_invalid");
      if (!header.pending) continue;
      for (const referenced_agent_id of new Set([agent_id, ...header.agent_ids])) result.push({ kind: kind === "delegation" ? "pending_delegation" : "pending_completion", owner_agent_id: agent_id, referenced_agent_id, record_id: header.record_id });
    }
  }
  return result;
}

/** 以权威完成日志证明历史 prompt 已终结；缺失不能被解释成空闲。 */
export async function has_delivered_session_turn(storage_root_path: string, session_id: string, turn_id: string): Promise<boolean> {
  const header = await read_session_completion_lifecycle(storage_root_path, session_id, turn_id);
  return header?.pending === false;
}

/** 读取已提交的权威 Turn 完成结果，不恢复执行/投递。 */
export async function read_session_completion(storage_root_path: string, session_id: string, turn_id: string): Promise<SessionCompletionRecord | undefined> {
  const key = createHash("sha256").update(`completion:${session_id}:${turn_id}`).digest("hex");
  try {
    const record = JSON.parse(await fs.readFile(path.join(storage_root_path, "completions", `${key}.json`), "utf8")) as SessionCompletionRecord;
    assert_completion_record(record);
    if (record.event.session_id !== session_id || record.event.turn_id !== turn_id) throw new Error("lifecycle_completion_identity_invalid");
    return record;
  } catch (error) { if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined; throw error; }
}

/** 目标 Turn 的精确有界证据查询，缺失日志与缺失头明确区分。 */
export async function read_session_completion_lifecycle(storage_root_path: string, session_id: string, turn_id: string): Promise<AgentLifecycleHeader | undefined> {
  const record_id = `completion:${session_id}:${turn_id}`;
  try { return await read_agent_lifecycle_header(path.join(storage_root_path, "completions", `${lifecycle_record_key(record_id)}.json`), "completion", record_id); }
  catch (error) { if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined; throw error; }
}

/** 不接受未知完成状态作为已终结证明，损坏日志保持显式失败。 */
function assert_completion_record(record: SessionCompletionRecord): void {
  if (!valid_reference_id(record?.event?.completion_id) || !valid_reference_id(record?.event?.session_id)
    || !valid_reference_id(record?.event?.turn_id) || !Array.isArray(record?.event?.messages)
    || !["prepared", "pending", "delivered"].includes(record.state)
    || (record.parent !== undefined && (!valid_reference_id(record.parent?.agent_id) || !valid_reference_id(record.parent?.session_id)))) {
    throw new Error("lifecycle_completion_record_invalid");
  }
}

/** 结构化身份必须是非空字符串；不接受任意业务值冒充路由。 */
function valid_reference_id(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}
