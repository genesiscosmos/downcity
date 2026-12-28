/** 本机窗口专属回调。只发送给当前注册的 Desktop；断开拒绝未完成的请求，绝不重放设置写入。 */
import type { MediaCommand } from './MediaCommand.js';
import { z } from 'zod';
import { randomUUID as random_uuid } from 'node:crypto';
import type { ApplicationObject } from '../../application/index.js';

export const public_settings = z.object({
  appearance_mode: z.enum(["light", "dark", "system"]),
  language: z.enum(["en", "zh"]),
  ui_scale: z.number().min(0.85).max(1.2),
  show_reasoning: z.boolean(),
  show_context_usage: z.boolean(),
  auto_scroll: z.boolean(),
  spellcheck_enabled: z.boolean(),
});

export type PublicPreferences = z.infer<typeof public_settings>;

/** 系统展示使用的已提交任务事件。 */
export interface TaskNotice {
  /** 业务事实的去重标识。 */ event_id: string;
  /** 点击通知时定位的任务。 */ task_id: string;
  /** 已提交的任务状态。 */ kind: 'reminder' | 'review' | 'success' | 'failure' | 'trigger_failure' | 'missed';
  /** 系统通知标题。 */ title: string;
  /** 短摘要，不包含完整执行正文。 */ body?: string;
  /** 点击时定位执行记录。 */ run_timestamp?: string;
}

export type DesktopEvent = {
  /** 已授权的本地播放器操作。 */ event: 'media';
  /** 设备确认或中断时匹配的唯一标识。 */ request_id: string;
  /** 文件操作只携带已验证的真实路径。 */ command: MediaCommand;
} | {
  /** 终止仍在等待设备确认的请求。 */ event: 'media_cancel';
  /** 仅中断同一次播放。 */ request_id: string;
} | {
  /** 任务状态只推送给当前客户端。 */ event: 'task_notice';
  /** 已裁剪的通知内容。 */ notice: TaskNotice;
} | {
  /** 只有已授权的 Application 调用可请求读写客户端偏好。 */ event: 'preferences';
  /** 本次操作的一次性回执标识。 */ request_id: string;
  /** 缺省表示读取，存在表示提交指定的公开字段。 */ patch?: Partial<PublicPreferences>;
};

export class DesktopEvents {
  private send?: (event: DesktopEvent) => void;
  private readonly pending = new Map<string, (value?: unknown) => void>();

  attach(send: (event: DesktopEvent) => void) {
    this.detach();
    this.send = send;
    return () => { if (this.send === send) this.detach(); };
  }

  private detach() {
    for (const finish of this.pending.values()) finish();
    this.send = undefined;
  }

  notify(notice: TaskNotice) { this.send?.({ event: 'task_notice', notice }); }

  async reply(request_id: string, value: unknown) {
    this.pending.get(request_id)?.(value);
    return null;
  }

  media(command: MediaCommand, signal?: AbortSignal) {
    return this.exchange(id => ({ event: 'media', request_id: id, command }), signal);
  }

  private async request(patch?: Partial<PublicPreferences>) {
    const value = await this.exchange(id => ({ event: 'preferences', request_id: id, patch }));
    const result = public_settings.safeParse(value);
    if (result.success) return result.data;
    throw new Error(value === 'settings_effect_failed' ? value : 'desktop_unavailable');
  }

  private exchange(create: (id: string) => DesktopEvent, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const send = this.send;
    if (!send || this.pending.size >= 32) throw new Error('desktop_unavailable');
    const request_id = random_uuid();
    const event = create(request_id);
    return new Promise<unknown>((resolve, reject) => {
      const cancel = () => {
        finish();
        if (event.event === 'media' && this.send === send) {
          try { send({ event: 'media_cancel', request_id }); } catch { /* disconnected */ }
        }
      };
      const finish = (value?: unknown) => {
        clearTimeout(timer);
        this.pending.delete(request_id);
        signal?.removeEventListener('abort', cancel);
        if (value == null) reject(signal?.reason ?? new Error('desktop_unavailable'));
        else resolve(value);
      };
      // 设备自身有 15 秒启动超时，留出回执传输时间。
      const timer = setTimeout(cancel, event.event === 'media' ? 18000 : 15000);
      this.pending.set(request_id, value => value === undefined ? cancel() : finish(value));
      signal?.addEventListener('abort', cancel, { once: true });
      try { send(event); } catch { finish(); }
    });
  }

  application(): ApplicationObject {
    return { name: "desktop", contract: z.object({ settings: z.object({
      get: z.function({ input: [z.object({}).strict()], output: public_settings }).describe("Read this Desktop host's public appearance and interaction preferences. Secret settings are excluded."),
      update: z.function({ input: [public_settings.partial().strict()], output: public_settings }).describe("Persist public preferences and apply the same events and effects as Settings UI. settings_effect_failed means persistence succeeded; read settings before retrying."),
    }) }), authorize: call => {
      if (!call.context.session) throw new Error("permission_denied: trusted Session required");
    }, bind: () => ({ settings: {
      get: () => this.request(),
      update: (input: Partial<PublicPreferences>) => this.request(public_settings.partial().strict().parse(input)),
    } }) };
  }
}
