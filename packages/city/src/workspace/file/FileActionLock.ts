/**
 * 本地文件工具事务锁。真实路径作为锁键，使多个 Workspace 与进程协调同一文件。
 * 使用原子 mkdir 获取独占权；正常结束释放，崩溃残留不按时间抢占，避免慢事务双持锁。
 * 该锁只约束遵循协议的工具；编辑器、shell 和底层 FileSystem 写入仍需提交前复核。
 */
import { mkdir, realpath, rmdir, writeFile, unlink } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

/** 在用户私有临时目录中串行执行同一真实路径的完整工具事务。 */
export async function with_file_action_lock<T>(file_path: string, action: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  const lock_root = path.join(await realpath(tmpdir()), `downcity-file-actions-${process.getuid?.() ?? "user"}`);
  await mkdir(lock_root, { recursive: true, mode: 0o700 });
  const lock_path = path.join(lock_root, createHash("sha256").update(file_path).digest("hex"));
  const deadline = Date.now() + 10_000;
  while (true) {
    signal?.throwIfAborted();
    try {
      await mkdir(lock_path, { mode: 0o700 });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (Date.now() >= deadline) throw new Error(`File tool lock timed out: ${lock_path}. Check owner.json; remove this lock directory only after confirming its owning process has exited.`);
      await delay(20, undefined, { signal });
    }
  }
  try {
    await writeFile(path.join(lock_path, "owner.json"), JSON.stringify({ pid: process.pid, file_path }), { mode: 0o600 });
    signal?.throwIfAborted();
    return await action();
  } finally {
    // 只移除自己创建的锁；不清理其他事务或超时锁。
    await unlink(path.join(lock_path, "owner.json")).catch(() => undefined);
    await rmdir(lock_path);
  }
}
