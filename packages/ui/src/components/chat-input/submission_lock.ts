/** 按草稿身份持有提交锁；展开、收起与 Session 切换不改变进行中的提交。 */
import { useCallback, useSyncExternalStore } from "react";

const pending_submissions = new Map<string, symbol>();
const listeners = new Set<() => void>();

/** 同步发布锁变化，多个输入宿主读取相同的提交事实。 */
function notify(): void {
  for (const listener of listeners) listener();
}

/** 订阅共享提交锁。 */
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** 读取指定草稿的锁，与编辑器实例的挂载周期无关。 */
export function use_submission_lock(editor_key: string, draft_scope?: string): boolean {
  const key = JSON.stringify([editor_key, draft_scope]);
  const get_snapshot = useCallback(() => pending_submissions.has(key), [key]);
  return useSyncExternalStore(subscribe, get_snapshot, get_snapshot);
}

/** 同步取得唯一提交权；只允许创建锁的请求释放，迟到完成不影响下一次提交。 */
export function begin_submission_lock(editor_key: string, draft_scope?: string): (() => void) | undefined {
  const key = JSON.stringify([editor_key, draft_scope]);
  if (pending_submissions.has(key)) return;
  const token = Symbol(key);
  pending_submissions.set(key, token);
  notify();
  return () => {
    if (pending_submissions.get(key) !== token) return;
    pending_submissions.delete(key);
    notify();
  };
}
