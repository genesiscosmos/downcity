/** Task 自己解释定义中的 Agent 强引用；存储格式变化只影响 Task owner。 */
import fs from "node:fs/promises";
import path from "node:path";
import type { TaskDefinitionV1 } from "../types/Task.js";
import { parseTaskDefinition } from "./Model.js";
import { getTaskRootDir, getTaskPath } from "./Paths.js";

/** 只把实际执行者计入强引用。个人提醒由调度器直接发送，来源和投递地址都不参与执行。 */
export function task_agent_ids(task: Pick<TaskDefinitionV1, "kind" | "agent_id">): string[] {
  return task.kind !== "user" && task.agent_id ? [task.agent_id] : [];
}

/** 只读正式定义，不初始化仓储或调度器，不读取执行正文。 */
export async function read_task_agent_references(storage_path: string, agent_id: string): Promise<Record<string, unknown>[]> {
  const references: Record<string, unknown>[] = [];
  const entries = await fs.readdir(getTaskRootDir(storage_path), { withFileTypes: true }).catch((error: unknown) => {
    if (is_missing(error)) return [];
    throw error;
  });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const file_path = getTaskPath(storage_path, entry.name);
    const text = await fs.readFile(file_path, "utf8").catch((error: unknown) => { if (is_missing(error)) return null; throw error; });
    if (text === null) continue;
    const parsed = parseTaskDefinition({ taskId: entry.name, text, task_file_path: file_path, data_path: storage_path });
    if (!parsed.ok) throw new Error(`Cannot verify Task references: ${entry.name}`);
    if (task_agent_ids(parsed.task).includes(agent_id)) references.push({ kind: "task", task_id: entry.name });
  }
  return references;
}

/** 离线装配沿用 Task 默认存储路径；不创建 Block。 */
export function task_storage_path(root_path: string): string { return path.join(root_path, "blocks", "task", "data", "shared"); }
function is_missing(error: unknown): boolean { return error instanceof Error && "code" in error && error.code === "ENOENT"; }
