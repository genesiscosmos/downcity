/**
 * Workspace 文件系统类型。
 *
 * 关键点（中文）
 * - 同一接口可分别约束项目目录和 Agent private runtime directory 私有数据目录。
 * - 每个实例只允许访问自己的已解析根目录。
 */

import type {
  FileToolActionRequest,
  FileToolActionResult,
} from "./FileTool.js";
import type {
  SearchToolActionRequest,
  SearchToolActionResult,
} from "./SearchTool.js";
import type { WorkspaceFileMutationObserver } from "./WorkspaceFileMutation.js";

/** Workspace 目录中的稳定条目摘要。 */
export interface WorkspaceDirectoryEntry {
  /** 当前条目的原始文件名。 */
  name: string;
  /** 当前条目是否为普通目录。 */
  is_directory: boolean;
  /** 当前条目是否为普通文件。 */
  is_file: boolean;
}

/** 在一次有界读取回调期间保持同一文件视图；不得将句柄传出回调。 */
export interface FileRangeReader {
  /** 打开时的文件总字节数。 */
  readonly size: number;
  /** 从零基偏移精确读取 1 至 65536 字节；越界或提前结束必须失败。 */
  read(offset: number, length: number): Promise<Uint8Array>;
}

/** 受单一根目录约束的文件能力。 */
export interface FileSystem {
  /** 已解析且不可变的受控根目录。 */
  readonly root_path: string;

  /** 将 Workspace 内的相对路径片段解析为本地绝对路径。 */
  resolve_path(...segments: string[]): string;

  /** 判断 Workspace 内的文件或目录是否存在。 */
  path_exists(file_path: string): Promise<boolean>;

  /** 读取 Workspace 内文件的完整字节内容。 */
  read_file(file_path: string): Promise<Uint8Array>;

  /** 在同一受控文件边界内读取普通文件；超出预算、取消或越界必须拒绝，不返回截断内容。 */
  read_file_bounded?(file_path: string, max_bytes: number, abort_signal?: AbortSignal): Promise<Uint8Array>;

  /** 固定文件视图分段读取，供大文件分页使用；操作返回或失败时释放底层资源。 */
  with_file_reader?<T>(file_path: string, action: (reader: FileRangeReader) => Promise<T>): Promise<T>;

  /** 读取 Workspace 内普通文件的字节大小。 */
  file_size(file_path: string): Promise<number>;

  /** 创建 Workspace 内目录及缺失的父目录。 */
  ensure_directory(directory_path: string): Promise<void>;

  /** 删除 Workspace 内文件或目录；目标不存在时视为成功。 */
  remove_path(target_path: string): Promise<void>;

  /** 原子移动 Workspace 内的文件或目录，不覆盖已有目标。 */
  move_path(source_path: string, target_path: string): Promise<void>;

  /** 读取 Workspace 内目录的直接子条目。 */
  read_directory(directory_path: string): Promise<WorkspaceDirectoryEntry[]>;

  /** 原子创建或覆盖 Workspace 内的完整文件内容。 */
  write_file_atomically(file_path: string, content: string | Uint8Array): Promise<void>;

  /** 向 Workspace 文件末尾追加完整字节内容。 */
  append_file(file_path: string, content: string | Uint8Array): Promise<void>;

  /**
   * 使用 Workspace 内的独占锁串行执行文件事务。
   *
   * @param lock_path 锁文件路径；调用完成后由 FileSystem 自动释放。
   * @param action 获得锁后执行的事务；异常会原样向调用方抛出。
   */
  with_file_lock<T>(lock_path: string, action: () => Promise<T>): Promise<T>;

  /** 执行一次受项目根目录限制的结构化文件操作，并可观察成功提交的修改事实。 */
  run_file_action(
    request: FileToolActionRequest,
    observer?: WorkspaceFileMutationObserver,
    /** 当前工具调用取消信号；大文本扫描在块边界检查。 */
    abort_signal?: AbortSignal,
    /** 当前 Session 的有界文件观察版本；仅成功观察或提交后更新。 */
    observed_versions?: Map<string, string>,
  ): Promise<FileToolActionResult>;

  /** 执行一次受项目根目录限制的结构化搜索操作。 */
  run_search_action(request: SearchToolActionRequest): Promise<SearchToolActionResult>;
}

/** 读取完整文件时保留字节序标记，与既有 UTF-8 文件读取语义一致。 */
const utf8_decoder = new TextDecoder("utf-8", { ignoreBOM: true });

/** 将完整字节视图解码为文本；流式输出由接收端单独维护解码状态。 */
export function decode_utf8(bytes: Uint8Array): string {
  return utf8_decoder.decode(bytes);
}
