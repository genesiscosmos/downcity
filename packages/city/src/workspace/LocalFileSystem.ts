/**
 * LocalFileSystem：基于 Node.js 的本地 Workspace 文件能力。
 *
 * 职责说明（中文）
 * - 为 File/Search Tool 提供单一 rooted 文件边界。
 * - 复用统一路径策略、原子写入、符号链接校验与有界搜索实现。
 * - 不执行任意 Shell 命令，也不感知 Agent、Session 或 Store。
 */

import type {
  FileSystem,
  WorkspaceDirectoryEntry,
} from "@downcity/type/workspace";
import type {
  FileToolActionRequest,
  FileToolActionResult,
} from "@downcity/type/workspace";
import type {
  SearchToolActionRequest,
  SearchToolActionResult,
} from "@downcity/type/workspace";
import { run_file_action } from "@/workspace/file/FileActionRuntime.js";
import { resolve_file_tool_path } from "@/workspace/file/FilePathPolicy.js";
import { constants } from "node:fs";
import { run_search_action } from "@/workspace/search/SearchActionRuntime.js";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  access,
  appendFile,
  chmod,
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import { write_file_atomically } from "@/workspace/file/FileAtomicWriter.js";
import type { LocalFileSystemOptions } from "@/types/workspace/LocalFileSystem.js";
import type { WorkspaceFileMutationObserver } from "@downcity/type/workspace";
import type { WorkspaceSandboxMount } from "@downcity/type/shell";

const FILE_LOCK_STALE_MS = 120_000;
const FILE_LOCK_TIMEOUT_MS = FILE_LOCK_STALE_MS * 2;
const FILE_LOCK_RETRY_MS = 40;

/** 等待指定毫秒数，避免争锁循环持续占用事件循环。 */
async function wait_for_lock_retry(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, FILE_LOCK_RETRY_MS);
  });
}

/** Node.js 本地文件系统实现。 */
export class LocalFileSystem implements FileSystem {
  /** 已解析且不可变的项目根目录。 */
  readonly root_path: string;

  /** 新建目录使用的可选权限。 */
  private readonly directory_mode?: number;

  /** 新建文件使用的可选权限。 */
  private readonly file_mode?: number;

  /** 当前隔离环境已成立挂载的惰性提供者。 */
  private readonly read_sandbox_mounts?: () => readonly WorkspaceSandboxMount[];

  constructor(input: string | LocalFileSystemOptions) {
    const options = typeof input === "string" ? { root_path: input } : input;
    this.root_path = path.resolve(options.root_path);
    this.directory_mode = options.directory_mode;
    this.file_mode = options.file_mode;
    this.read_sandbox_mounts = options.read_sandbox_mounts;
  }

  /** 将相对路径安全解析到当前 Workspace 根目录。 */
  resolve_path(...segments: string[]): string {
    const resolved_path = path.resolve(this.root_path, ...segments);
    const relative_path = path.relative(this.root_path, resolved_path);
    if (
      relative_path === ".." ||
      relative_path.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative_path)
    ) {
      throw new Error(`Path escapes Workspace: ${segments.join(path.sep)}`);
    }
    return resolved_path;
  }

  /** 判断 Workspace 路径是否存在。 */
  async path_exists(file_path: string): Promise<boolean> {
    return await access(this.resolve_path(file_path))
      .then(() => true)
      .catch(() => false);
  }

  /** 读取 Workspace 文件的完整字节内容。 */
  async read_file(file_path: string): Promise<Buffer> {
    return await readFile(this.resolve_path(file_path));
  }

  /** 资源校验复用文件工具真实路径策略；从同一描述符有界读取，禁止符号链接与非普通文件。 */
  async read_file_bounded(file_path: string, max_bytes: number, abort_signal?: AbortSignal): Promise<Buffer> {
    if (!Number.isSafeInteger(max_bytes) || max_bytes < 1 || max_bytes > 8 * 1024 * 1024) throw new Error("Invalid resource byte budget");
    abort_signal?.throwIfAborted();
    const resolved = await resolve_file_tool_path({ root_path: this.root_path, file_path, allow_missing: false, mounts: [...(this.read_sandbox_mounts?.() ?? [])] });
    const file = await open(resolved.file_path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const metadata = await file.stat();
      if (!metadata.isFile() || metadata.size > max_bytes) throw new Error("Resource must be a regular file within byte budget");
      const bytes = Buffer.alloc(Math.min(metadata.size + 1, max_bytes + 1));
      let offset = 0;
      while (offset < bytes.length) {
        abort_signal?.throwIfAborted();
        const { bytesRead: bytes_read } = await file.read(bytes, offset, Math.min(64 * 1024, bytes.length - offset), offset);
        if (!bytes_read) break;
        offset += bytes_read;
      }
      if (offset > max_bytes || offset !== metadata.size || (await file.stat()).size !== metadata.size) throw new Error("Resource changed or exceeded byte budget while reading");
      abort_signal?.throwIfAborted();
      return bytes.subarray(0, offset);
    } finally { await file.close(); }
  }

  /** 在固定的受控文件描述符上分页，短读继续补齐，异常时同样关闭。 */
  async with_file_reader<T>(file_path: string, action: (reader: import("@downcity/type/workspace").FileRangeReader) => Promise<T>): Promise<T> {
    const resolved = await resolve_file_tool_path({ root_path: this.root_path, file_path, allow_missing: false });
    const file = await open(resolved.file_path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const metadata = await file.stat();
      if (!metadata.isFile()) throw new Error("Expected a regular file");
      return await action({ size: metadata.size, read: async (offset, length) => {
        if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 1 || length > 65536 || offset + length > metadata.size) throw new RangeError("Invalid file range");
        const bytes = Buffer.alloc(length);
        let filled = 0;
        while (filled < length) {
          const { bytesRead: count } = await file.read(bytes, filled, length - filled, offset + filled);
          if (!count) throw new Error("File changed during range read");
          filled += count;
        }
        return bytes;
      } });
    } finally { await file.close(); }
  }

  /** 读取普通文件的字节大小。 */
  async file_size(file_path: string): Promise<number> {
    return (await stat(this.resolve_path(file_path))).size;
  }

  /** 创建目录及缺失的父目录。 */
  async ensure_directory(directory_path: string): Promise<void> {
    const resolved_path = this.resolve_path(directory_path);
    await mkdir(resolved_path, {
      recursive: true,
      ...(this.directory_mode !== undefined ? { mode: this.directory_mode } : {}),
    });
    if (this.directory_mode !== undefined) {
      await chmod(resolved_path, this.directory_mode);
    }
  }

  /** 递归删除文件或目录；不存在时保持幂等。 */
  async remove_path(target_path: string): Promise<void> {
    await rm(this.resolve_path(target_path), { recursive: true, force: true });
  }

  /** 使用同一 Workspace 文件系统内的 rename 原子移动路径。 */
  async move_path(source_path: string, target_path: string): Promise<void> {
    await rename(
      this.resolve_path(source_path),
      this.resolve_path(target_path),
    );
  }

  /** 返回目录直接子项的最小稳定结构。 */
  async read_directory(
    directory_path: string,
  ): Promise<WorkspaceDirectoryEntry[]> {
    const entries = await readdir(this.resolve_path(directory_path), {
      withFileTypes: true,
    });
    return entries.map((entry) => ({
      name: entry.name,
      is_directory: entry.isDirectory(),
      is_file: entry.isFile(),
    }));
  }

  /** 使用同目录临时文件与 fsync 原子覆盖 Workspace 文件。 */
  async write_file_atomically(
    file_path: string,
    content: string | Buffer,
  ): Promise<void> {
    const resolved_path = this.resolve_path(file_path);
    await mkdir(path.dirname(resolved_path), {
      recursive: true,
      ...(this.directory_mode !== undefined ? { mode: this.directory_mode } : {}),
    });
    const mode = await stat(resolved_path)
      .then((value) => value.mode)
      .catch(() => undefined);
    await write_file_atomically({
      file_path: resolved_path,
      content: Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8"),
      overwrite: true,
      ...(typeof mode === "number"
        ? { mode }
        : this.file_mode !== undefined
          ? { mode: this.file_mode }
          : {}),
    });
  }

  /** 串行调用方可使用的文件追加能力。 */
  async append_file(file_path: string, content: string | Buffer): Promise<void> {
    const resolved_path = this.resolve_path(file_path);
    await mkdir(path.dirname(resolved_path), {
      recursive: true,
      ...(this.directory_mode !== undefined ? { mode: this.directory_mode } : {}),
    });
    await appendFile(
      resolved_path,
      Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8"),
      this.file_mode !== undefined ? { mode: this.file_mode } : undefined,
    );
  }

  /** 使用跨进程锁文件串行执行 Workspace 文件事务。 */
  async with_file_lock<T>(
    lock_path: string,
    action: () => Promise<T>,
  ): Promise<T> {
    const resolved_lock_path = this.resolve_path(lock_path);
    await mkdir(path.dirname(resolved_lock_path), { recursive: true });
    const token = `${process.pid}:${Date.now()}:${randomUUID()}`;
    const started_at = Date.now();

    while (true) {
      try {
        const lock_file = await open(
          resolved_lock_path,
          "wx",
          this.file_mode ?? 0o666,
        );
        await lock_file.writeFile(token, "utf8");
        await lock_file.close();
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        try {
          const lock_stat = await stat(resolved_lock_path);
          if (Date.now() - lock_stat.mtimeMs > FILE_LOCK_STALE_MS) {
            await rm(resolved_lock_path, { force: true });
          }
        } catch {
          // 锁可能已由持有者释放，下一轮直接重新竞争。
        }
        if (Date.now() - started_at > FILE_LOCK_TIMEOUT_MS) {
          throw new Error(`Workspace file lock timeout: ${resolved_lock_path}`);
        }
        await wait_for_lock_retry();
      }
    }

    try {
      return await action();
    } finally {
      try {
        if ((await readFile(resolved_lock_path, "utf8")).trim() === token) {
          await rm(resolved_lock_path, { force: true });
        }
      } catch {
        // 锁已被清理时无需再次处理。
      }
    }
  }

  /** 执行一次结构化文件操作。 */
  async run_file_action(
    request: FileToolActionRequest,
    observer?: WorkspaceFileMutationObserver,
    abort_signal?: AbortSignal,
    observed_versions?: Map<string, string>,
  ): Promise<FileToolActionResult> {
    return await run_file_action({
      root_path: this.root_path,
      observed_versions,
      ...(this.mounts() ? { mounts: this.mounts() } : {}),
      ...(observer ? { mutation_observer: observer } : {}),
      ...(abort_signal ? { abort_signal } : {}),
    }, request);
  }

  /** 执行一次结构化搜索操作。 */
  async run_search_action(
    request: SearchToolActionRequest,
  ): Promise<SearchToolActionResult> {
    return await run_search_action({
      root_path: this.root_path,
      ...(this.mounts() ? { mounts: this.mounts() } : {}),
    }, request);
  }

  /** 读取当前隔离环境已成立挂载；未接入沙箱时为空。 */
  private mounts(): readonly WorkspaceSandboxMount[] {
    return this.read_sandbox_mounts?.() ?? [];
  }
}
