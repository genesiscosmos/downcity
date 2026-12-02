/** Memory owner 的持久化占用投影；只解释 Job 与订阅状态，不恢复计算或投递。 */
import fs from "node:fs/promises";
import path from "node:path";
import type { MemoryJob } from "../types/MemoryJob.js";
import type { MemoryDreamLedger } from "../types/MemoryDream.js";
import type { MemoryResultSubscription } from "../types/MemoryDelivery.js";

/** Job 计算、提交以及尚未确认反馈都保护其执行/来源/接收 Agent。 */
export async function read_memory_agent_references(storage_path: string, agent_id: string, platform_root_path?: string): Promise<Record<string, unknown>[]> {
  const references: Record<string, unknown>[] = [];
  const jobs = await read_records<MemoryJob>(path.join(storage_path, "processing", "records-v2", "jobs"));
  const by_id = new Map(jobs.map(job => [job.job_id, job]));
  for (const job of jobs) {
    if (!job.job_id || !job.access?.agent_id || !job.status) throw new Error("Invalid Memory Job reference");
    if ([job.access.agent_id, job.execution_agent_id, ...(job.sources ?? []).map(source => source.agent_id)].includes(agent_id) && ["queued", "running", "committing", "retry_wait"].includes(job.status)) {
      references.push({ kind: "memory_job", job_id: job.job_id, status: job.status });
    }
  }
  for (const subscription of await read_records<MemoryResultSubscription>(path.join(storage_path, "delivery", "records-v2", "subscriptions"))) {
    if (!subscription.subscription_id || !subscription.recipient?.agent_id) throw new Error("Invalid Memory subscription reference");
    if (subscription.recipient.agent_id !== agent_id) continue;
    const job = by_id.get(subscription.job_id);
    const terminal_generation = job && ["succeeded", "skipped", "failed"].includes(job.status) ? `${job.attempt}:${job.status}` : undefined;
    if (subscription.pending || !subscription.delivery_status || !job || (terminal_generation && subscription.delivered_generation !== terminal_generation)) {
      references.push({ kind: "memory_delivery", subscription_id: subscription.subscription_id, job_id: subscription.job_id });
    }
  }
  if (platform_root_path) for (const ledger of await read_records<MemoryDreamLedger>(path.join(platform_root_path, "memory", "dreaming", "records-v2", "scopes"))) {
    if (!ledger.scope?.agent_id || !Array.isArray(ledger.batches)) throw new Error("Invalid Memory dream reference");
    if (ledger.scope.agent_id !== agent_id) continue;
    const pending_batches = ledger.batches.filter(batch => ["planned", "queued"].includes(batch.status));
    if (ledger.enabled || pending_batches.length) references.push({ kind: "memory_dream_scope", scope: ledger.scope.scope,
      enabled: ledger.enabled, batch_ids: pending_batches.map(batch => batch.batch_id) });
    // 旧账本尚无生命期印记时，未处理输入仍是可能恢复的强引用。
    else if (!ledger.agent_generations?.[agent_id] && ledger.signals.some(signal => signal.state !== "processed")) {
      references.push({ kind: "memory_dream_legacy_backlog", scope: ledger.scope.scope });
    }
  }
  return references;
}

/** 缺失账本为空；损坏、权限和 I/O 异常必须向所有者报告层传播。 */
async function read_records<T>(directory: string): Promise<T[]> {
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
    throw error;
  });
  const records: T[] = [];
  for (const entry of entries) if (entry.isFile() && /^[a-f0-9]{64}\.json$/u.test(entry.name)) records.push(JSON.parse(await fs.readFile(path.join(directory, entry.name), "utf8")) as T);
  return records;
}
