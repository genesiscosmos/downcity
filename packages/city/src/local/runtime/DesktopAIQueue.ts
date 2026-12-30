/**
 * 本机 AI 后台任务唤醒器。SQLite 中的任务和 SDK 领取租约是唯一执行依据。
 * 定时器只负责唤醒已有任务；进程退出后从库恢复查询和结算，绝不重发图片创建请求。
 */
import { DatabaseSync } from 'node:sqlite';
import type { Downtown } from '@downcity/downtown';

/** 仅绑定到 Desktop 独占的 AIService，调用方在 ready 后恢复、销毁实例前关闭。 */
export function desktop_ai_queue(queue: Downtown['queue']) {
  const timers = new Map<string, NodeJS.Timeout>();
  const running = new Set<Promise<void>>();
  let closed = false;
  function schedule(kind: 'image/fetch' | 'settlement/process', id: string, delay = 1000) {
    if (closed) return;
    const key = `${kind}:${id}`;
    clearTimeout(timers.get(key));
    const timer = setTimeout(() => {
      timers.delete(key);
      const input = kind === 'image/fetch' ? { job_id: id } : { usage_id: id };
      const task = Promise.resolve().then(() => queue.call({ service: 'ai', action: kind, input })).then(() => {}, () => {
        if (!timers.has(key)) schedule(kind, id, 30000);
      });
      running.add(task);
      void task.finally(() => running.delete(task));
    }, Math.min(2147483647, Math.max(250, delay)));
    timers.set(key, timer.unref());
  }
  queue.use({ async send(message) {
    const kind = message.action;
    const id = kind === 'image/fetch' ? message.input?.job_id : message.input?.usage_id;
    if (message.service !== 'ai' || (kind !== 'image/fetch' && kind !== 'settlement/process') || typeof id !== 'string' || !id) {
      throw Error('unsupported_desktop_ai_job');
    }
    schedule(kind, id, message.delay_ms);
  } });
  return {
    recover(filename: string) {
      const db = new DatabaseSync(filename, { readOnly: true });
      try {
        const images = db.prepare(`SELECT job_id, status, poll_after_ms FROM async_jobs
          WHERE service_id='ai' AND job_type='ai.image.generate' AND status IN ('queued','running','fetching')`).all();
        const settlements = db.prepare(`SELECT usage_id, next_attempt_at, lease_expires_at FROM service_ai_settlement_jobs
          WHERE status IN ('pending','retryable','processing')`).all();
        for (const row of images) {
          // 旧进程领取中的任务先等待 SDK 的五分钟领取租约过期。
          schedule('image/fetch', String(row.job_id), row.status === 'fetching' ? 301000 : Number(row.poll_after_ms) || 1000);
        }
        for (const row of settlements) {
          const due = Math.max(Date.parse(String(row.next_attempt_at)) || 0, Date.parse(String(row.lease_expires_at)) || 0);
          schedule('settlement/process', String(row.usage_id), due - Date.now());
        }
      } finally { db.close(); }
    },
    async close() {
      closed = true;
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      await Promise.allSettled(running);
    },
  };
}
