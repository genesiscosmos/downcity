/**
 * Agent owner 生命周期的只读事实投影。
 * 跨 Agent 只检查现有委派和完成日志；目标自身额外投影非归档 canonical 生命周期。
 * 不恢复执行、不投递通知、不创建数据库，未知证据显式返回而不解释为空闲。
 */
import fs from "node:fs/promises";
import type { AgentLifecycleReference } from "../../types/agent/AgentLifecycleReference.js";
import { AgentSessionBrowser } from "./agent-db/AgentSessionBrowser.js";
import { read_agent_pending_references, read_session_completion_lifecycle } from "./AgentPendingReferences.js";

/** storage_root_path 是 owner 自有存储根；结果仅包含依赖 target 的证据，由宿主决定删除策略。 */
export async function read_agent_lifecycle_references(
  storage_root_path: string, owner_agent_id: string, target_agent_id: string,
): Promise<AgentLifecycleReference[]> {
  const result: AgentLifecycleReference[] = [];
  const identity = { owner_agent_id, referenced_agent_id: target_agent_id };
  const unknown_storage = (reason: string): void => { result.push({ ...identity, kind: "unknown_storage", reason }); };
  try {
    if (!(await fs.stat(storage_root_path)).isDirectory()) throw new Error("lifecycle_storage_not_directory");
  } catch (error) {
    unknown_storage(storage_failure_reason("owner_root", error));
    return result;
  }
  try {
    result.push(...(await read_agent_pending_references(storage_root_path, owner_agent_id))
      .filter(reference => reference.referenced_agent_id === target_agent_id));
  } catch (error) { unknown_storage(storage_failure_reason("owner_records", error)); }

  if (owner_agent_id !== target_agent_id) return result;
  const browser = new AgentSessionBrowser({ agent_id: owner_agent_id, storage_root_path });
  try {
    const evidence = await browser.lifecycle_evidence();
    // 同一 Turn 的多条 User 输入共用一个完成日志，只保存身份与结论，不积累正文快照。
    const checked_turns = new Set<string>();
    for (const item of evidence) {
      const address = { ...identity, session_id: item.session_id, ...(item.turn_id ? { turn_id: item.turn_id } : {}) };
      if (item.kind !== "user_turn") {
        result.push({ ...address, kind: item.kind === "streaming" ? "pending_turn" : "pending_interaction",
          record_id: item.record_id, reason: item.kind === "streaming" ? "canonical_agent_streaming" : "canonical_interaction_pending" });
        continue;
      }
      if (!item.turn_id) {
        result.push({ ...address, kind: "unknown_turn", record_id: item.record_id, reason: "canonical_user_turn_id_missing" });
        continue;
      }
      const key = `${item.session_id}:${item.turn_id}`;
      if (checked_turns.has(key)) continue;
      checked_turns.add(key);
      try {
        const completion = await read_session_completion_lifecycle(storage_root_path, item.session_id, item.turn_id);
        if (!completion) result.push({ ...address, kind: "unknown_turn", reason: "completion_record_missing" });
        else if (completion.pending) {
          // canonical done 和执行成功均不能替代各接收方已确认投递的权威事实。
          if (!result.some(reference => reference.kind === "pending_completion" && reference.record_id === completion.record_id)) {
            result.push({ ...address, kind: "pending_completion", record_id: completion.record_id,
              reason: "completion_delivery_pending" });
          }
        }
      } catch (error) {
        result.push({ ...address, kind: "unknown_storage", reason: storage_failure_reason("turn_completion", error) });
      }
    }
  } catch (error) { unknown_storage(storage_failure_reason("canonical_lifecycle", error)); }
  finally {
    try { await browser.dispose(); }
    catch (error) { unknown_storage(storage_failure_reason("reader_release", error)); }
  }
  return result;
}

/** 只暴露固定阶段、领域短码或文件错误码，原始日志与 SQL 错误正文不能流出。 */
function storage_failure_reason(stage: string, error: unknown): string {
  if (error instanceof SyntaxError) return `${stage}:invalid_record_json`;
  if (error instanceof Error) {
    const domain_code = /^(?:session_|lifecycle_)[a-z_]+/u.exec(error.message)?.[0];
    if (domain_code) return `${stage}:${domain_code}`;
    if ("code" in error && typeof error.code === "string" && /^E[A-Z]+$/u.test(error.code)) return `${stage}:${error.code}`;
  }
  return `${stage}:storage_read_failed`;
}
