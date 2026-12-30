/** Shell owner 的持久化进程/回投引用投影；仅检查快照，不重启、修复或推测进程已终止。 */
import { get_agent_main_workspace_id } from "../../workspace/WorkspaceIdentity.js";
import fs from "node:fs/promises";
import path from "node:path";
import type { ShellSessionSnapshot, ShellAgentReference, ShellWorkspaceAgentReference } from "@downcity/type/shell";
import { get_shell_root_dir, get_shell_snapshot_path } from "./Paths.js";

/** 私有主 Workspace 保护全部进程；共享项目只保护可信 completion_target 指向的 Agent。 */
export async function read_shell_agent_references(data_path: string, agent_id: string, private_workspace = false, live_shell_ids?: ReadonlySet<string>): Promise<ShellAgentReference[]> {
  const entries = await fs.readdir(get_shell_root_dir(data_path), { withFileTypes: true }).catch((error: unknown) => {
    if (missing(error)) return [];
    throw error;
  });
  const references: ShellAgentReference[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    let snapshot: ShellSessionSnapshot;
    try { snapshot = JSON.parse(await fs.readFile(get_shell_snapshot_path(data_path, entry.name), "utf8")) as ShellSessionSnapshot; }
    catch (error) { if (missing(error)) continue; throw error; }
    if (snapshot.shell_id !== entry.name || typeof snapshot.status !== "string") throw new Error("shell_snapshot_identity_invalid");
    if (!private_workspace && snapshot.completion_target?.agent_id !== agent_id) continue;
    const identity = { shell_id: entry.name, ...(snapshot.completion_target?.session_id ? { session_id: snapshot.completion_target.session_id } : {}) };
    if (["starting", "running"].includes(snapshot.status)) references.push({ ...identity,
      kind: live_shell_ids?.has(entry.name) ? "shell_process" : "shell_unknown_process", state: snapshot.status });
    if (snapshot.auto_notify_on_exit && snapshot.completion_target && !snapshot.notification_sent
      && !["discarded", "delivered"].includes(snapshot.notification_state ?? "")) references.push({ ...identity, kind: "shell_delivery", state: snapshot.notification_state ?? "pending" });
  }
  return references;
}

/** 本机 Shell scope 目录归 Shell 适配拥有，不创建 Workspace 或 LocalStorageProvider。 */
export async function read_local_shell_agent_references(root_path: string, agent_id: string): Promise<ShellWorkspaceAgentReference[]> {
  const scopes = path.join(root_path, "workspaces");
  const entries = await fs.readdir(scopes, { withFileTypes: true }).catch((error: unknown) => { if (missing(error)) return []; throw error; });
  const references: ShellWorkspaceAgentReference[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const workspace_id = decodeURIComponent(entry.name);
    for (const reference of await read_shell_agent_references(path.join(scopes, entry.name), agent_id, workspace_id === get_agent_main_workspace_id(agent_id))) references.push({ ...reference, workspace_id });
  }
  return references;
}
function missing(error: unknown): boolean { return error instanceof Error && "code" in error && error.code === "ENOENT"; }
