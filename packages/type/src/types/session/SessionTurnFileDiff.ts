/**
 * Session Turn 文件改动的跨包 canonical 数据类型。
 *
 * 这些类型描述一个 Turn 通过 Workspace 结构化 write/edit 工具成功提交的文件修改。
 * 数据作为 Assistant data part 持久化，因此历史恢复、远程传输和不同宿主共享同一事实源。
 */

/** 单个文件在当前 Turn 内的最终变化类型。 */
export type SessionTurnFileDiffStatus = "added" | "deleted" | "modified";

/** 当前 Turn 对单个 Workspace 文件产生的完整差异。 */
export interface SessionTurnFileDiff {
  /** 相对于 Workspace 根目录的文件路径，统一使用正斜杠。 */
  file: string;
  /** 文件在当前 Turn 结构化编辑前后状态之间的变化类型。 */
  status: SessionTurnFileDiffStatus;
  /** 当前 Turn 为该文件新增的文本行数；二进制文件固定为 0。 */
  additions: number;
  /** 当前 Turn 从该文件删除的文本行数；二进制文件固定为 0。 */
  deletions: number;
  /** Git unified diff；二进制文件可能只包含二进制变化说明。 */
  patch: string;
}

/** 持久化到 Assistant data part 的当前 Turn 文件改动汇总。 */
export interface SessionTurnFileDiffData {
  /** 当前 Turn 发生变化的文件，按路径稳定排序。 */
  files: SessionTurnFileDiff[];
  /** 全部变化文件的新增行数总和。 */
  additions: number;
  /** 全部变化文件的删除行数总和。 */
  deletions: number;
}

/** 当前 Turn 文件改动的最小实时摘要，用于 Thinking 状态行的轻量展示。 */
export interface SessionTurnFileDiffSummary {
  /** 当前 Turn 已发生结构化修改的文件数。 */
  files_count: number;
  /** 当前 Turn 已新增的文本行数总和。 */
  additions: number;
  /** 当前 Turn 已删除的文本行数总和。 */
  deletions: number;
}

/** 当前 Turn 文件改动使用的稳定 Assistant data part 类型。 */
export const SESSION_TURN_FILE_DIFF_DATA_TYPE = "data-session-turn-file-diff";

/** 从 Assistant data part 中读取经过校验的 Turn 文件改动。 */
export function read_session_turn_file_diff_data(
  part: {
    /** 原始 data part 的类型标识，其他类型不会按差异解释。 */ data_type?: unknown;
    /** 未经校验的跨进程或 JSON 消息内容。 */ data?: unknown;
  },
): SessionTurnFileDiffData | undefined {
  if (part.data_type !== SESSION_TURN_FILE_DIFF_DATA_TYPE) return undefined;
  if (!is_record(part.data) || !Array.isArray(part.data.files)) return undefined;
  const files = part.data.files.flatMap((candidate) => {
    const file_diff = read_file_diff(candidate);
    return file_diff ? [file_diff] : [];
  });
  if (files.length !== part.data.files.length) return undefined;
  const additions = read_count(part.data.additions);
  const deletions = read_count(part.data.deletions);
  if (additions === undefined || deletions === undefined) return undefined;
  return { files, additions, deletions };
}

/** 判断 data part 是否为有效的 Turn 文件改动。 */
export function is_session_turn_file_diff_data_part(
  part: Parameters<typeof read_session_turn_file_diff_data>[0],
): boolean {
  return read_session_turn_file_diff_data(part) !== undefined;
}

/** 读取单个文件差异并收窄未知 JSON。 */
function read_file_diff(input: unknown): SessionTurnFileDiff | undefined {
  if (!is_record(input)) return undefined;
  const file = typeof input.file === "string" ? input.file : "";
  const status = input.status;
  const additions = read_count(input.additions);
  const deletions = read_count(input.deletions);
  if (
    !file ||
    !is_file_diff_status(status) ||
    additions === undefined ||
    deletions === undefined ||
    typeof input.patch !== "string"
  ) return undefined;
  return { file, status, additions, deletions, patch: input.patch };
}

/** 文件状态只接受 canonical 三种值。 */
function is_file_diff_status(input: unknown): input is SessionTurnFileDiffStatus {
  return input === "added" || input === "deleted" || input === "modified";
}

/** 行数必须是非负整数。 */
function read_count(input: unknown): number | undefined {
  return Number.isInteger(input) && Number(input) >= 0 ? Number(input) : undefined;
}

/** 将未知值收窄为普通对象。 */
function is_record(input: unknown): input is Record<string, unknown> {
  return Boolean(input) && typeof input === "object" && !Array.isArray(input);
}
