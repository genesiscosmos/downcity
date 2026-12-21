/**
 * Agent 即时发送的短时等待窗口。Outbox 是投递状态的唯一来源。
 * 同一条消息可有多个幂等调用方；每个调用独立结束等待，不持有或取消平台请求。
 */
import type { MessengerStore } from "../storage/MessengerStore.js";
import type { MessengerOutboxRecord } from "../types/MessengerReliability.js";

/** 同步等待的上限与平台请求、队列租期相互独立。 */
const SEND_WAIT_MS = 15_000;

/** 根据持久记录生成回执，不把连接器的原始异常或附件内容传给模型。 */
function send_receipt(row: MessengerOutboxRecord) {
  const { delivery_id, status, external_message_id } = row;
  const base = { delivery_id, status };
  if (status === "delivered") {
    return { ...base, outcome: "confirmed", ...(external_message_id ? { external_message_id } : {}) } as const;
  }
  // failed 包含部分发送成功、连接中断等情况，不能断言对方未收到。
  if (status === "failed") return { ...base, outcome: "unconfirmed" } as const;
  if (status === "retry_wait") return { ...base, outcome: "queued" } as const;
  if (status === "pending" && row.available_at > Date.now()) return { ...base, outcome: "scheduled" } as const;
  return { ...base, outcome: "unknown" } as const;
}

/** 按 delivery_id 唤醒调用方，避免等待整个队列排空或轮询 SQLite。 */
export class MessengerSendReceipts {
  private readonly waiters = new Map<string, Set<() => void>>();

  /** 在触发队列前同步注册，避免漏掉同步失败或离线回排。幂等调用沿用原记录。 */
  async wait(store: MessengerStore, delivery: MessengerOutboxRecord, signal?: AbortSignal) {
    const initial = send_receipt(delivery);
    if (initial.outcome !== "unknown" || signal?.aborted) return initial;
    const id = delivery.delivery_id;
    await new Promise<void>(resolve => {
      const group = this.waiters.get(id) ?? new Set<() => void>();
      this.waiters.set(id, group);
      const finish = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", finish);
        group.delete(finish);
        if (!group.size) this.waiters.delete(id);
        resolve();
      };
      const timer = setTimeout(finish, SEND_WAIT_MS);
      group.add(finish);
      signal?.addEventListener("abort", finish, { once: true });
    });
    const latest = store.get_outbound(id);
    return latest ? send_receipt(latest) : initial;
  }

  /** 只在队列已记录本次尝试结果后通知。 */
  notify(id: string): void {
    this.waiters.get(id)?.forEach(finish => finish());
  }

  /** Runtime 关闭前释放所有调用，持久队列仍走正常的恢复流程。 */
  close(): void {
    for (const id of this.waiters.keys()) this.notify(id);
  }
}
