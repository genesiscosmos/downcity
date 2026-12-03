/**
 * 宿主的后台 Shell 输出只读投影。
 * 只访问已有内存及原执行路径脱敏后落盘的数据，不进入工具、Sandbox、进程恢复或通知路径。
 * 磁盘日志按字节读取有界尾部；快照保留最后已知状态，不据此推断进程是否仍然存活。
 */
import { open, readFile } from "node:fs/promises";
import type { ShellSessionSnapshot, WorkspaceShellOutput } from "@downcity/type/shell";
import type { ShellRuntimeState } from "./ShellRuntimeTypes.js";
import { get_shell_output_path, get_shell_snapshot_path } from "./Paths.js";

const OUTPUT_LIMIT = 256000;

/** 只将文件缺失解释为不存在；权限、损坏及其他读取错误向宿主传播。 */
function is_missing_file(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === "ENOENT";
}

/** UTF-8 一个字符最多四字节，额外余量用于丢弃尾部读取起点的不完整字符。 */
async function read_output_tail(file_path: string): Promise<string> {
  const file = await open(file_path, "r").catch((error: unknown) => {
    if (is_missing_file(error)) return null;
    throw error;
  });
  if (!file) return "";
  try {
    const { size } = await file.stat();
    const start = Math.max(0, size - (OUTPUT_LIMIT * 4 + 3));
    const buffer = Buffer.alloc(size - start);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead: bytes_read } = await file.read(buffer, length, buffer.length - length, start + length);
      if (!bytes_read) break;
      length += bytes_read;
    }
    let offset = 0;
    // 从 UTF-8 延续字节切入时跳过残片，不把它作为替换字符发布。
    if (start > 0) while (offset < length && (buffer[offset]! & 0xc0) === 0x80) offset += 1;
    return buffer.toString("utf8", offset, length);
  } finally {
    await file.close();
  }
}

/** 校验宿主投影所需字段；不修复或回写磁盘状态。 */
function parse_snapshot(text: string, shell_id: string): ShellSessionSnapshot {
  const snapshot = JSON.parse(text) as ShellSessionSnapshot | null;
  const owner = snapshot?.completion_target;
  if (!snapshot || snapshot.shell_id !== shell_id
    || !["exec", "session"].includes(snapshot.execution_mode)
    || !["starting", "running", "completed", "failed", "killed"].includes(snapshot.status)
    || typeof snapshot.cmd !== "string" || !Number.isFinite(snapshot.started_at)
    || !Number.isFinite(snapshot.output_chars) || snapshot.output_chars < 0
    || (snapshot.exit_code !== undefined && !Number.isFinite(snapshot.exit_code))
    || (owner !== undefined && (!owner || typeof owner.agent_id !== "string"
      || typeof owner.type !== "string" || typeof owner.session_id !== "string"))) {
    throw new Error(`Invalid Shell output snapshot: ${shell_id}`);
  }
  return snapshot;
}

/** 复制公开字段，防止宿主拿到可修改内部状态的引用。 */
function project_output(snapshot: ShellSessionSnapshot, text: string): WorkspaceShellOutput {
  const output = text.slice(-OUTPUT_LIMIT);
  return {
    shell_id: snapshot.shell_id,
    cmd: snapshot.cmd,
    ...(snapshot.completion_target ? { owner: {
      agent_id: snapshot.completion_target.agent_id,
      type: snapshot.completion_target.type,
      session_id: snapshot.completion_target.session_id,
    } } : {}),
    status: snapshot.status,
    output,
    truncated: text.length > output.length || snapshot.output_chars > output.length,
    ...(snapshot.exit_code !== undefined ? { exit_code: snapshot.exit_code } : {}),
    started_at: snapshot.started_at,
  };
}

/**
 * 优先读取内存启动/运行/终态事实；内存清理后只读既有磁盘快照及日志。
 * 不调用 resolve_session：该工具辅助路径会全量读取日志并吞掉快照读取错误。
 */
export async function read_session_output(
  state: ShellRuntimeState,
  data_path: string | undefined,
  shell_id: string,
): Promise<WorkspaceShellOutput | null> {
  // Shell ID 必须是单一路径段，禁止宿主输入逃逸当前 Workspace 的私有数据目录。
  if (!/^[a-zA-Z0-9_-]+$/.test(shell_id)) return null;
  const session = state.sessions.get(shell_id);
  if (session) return session.snapshot.execution_mode === "session"
    ? project_output(session.snapshot, session.output_text) : null;
  const starting = state.starting_sessions.get(shell_id);
  if (starting) return starting.execution_mode === "session" ? project_output(starting, "") : null;
  if (!data_path) return null;
  let text: string;
  try {
    text = await readFile(get_shell_snapshot_path(data_path, shell_id), "utf8");
  } catch (error) {
    if (is_missing_file(error)) return null;
    throw error;
  }
  const snapshot = parse_snapshot(text, shell_id);
  if (snapshot.execution_mode !== "session") return null;
  return project_output(snapshot, await read_output_tail(get_shell_output_path(data_path, shell_id)));
}
