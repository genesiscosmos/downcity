/** 账号私有的微信回复上下文及轮询游标；同步原子替换，令牌不进入 Messenger 公共 Store。 */
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, unlinkSync } from "node:fs";
import path from "node:path";

/** 私有文件格式，所有对端键均使用哈希，避免路径与对象原型问题。 */
interface WechatPrivateState {
  /** 只有整批可靠接收后才保存的服务端游标。 */
  cursor: string;
  /** 对端哈希到回复上下文的映射，绝不投影到 UI、日志或 Prompt。 */
  contexts: Record<string, string>;
  /** 已明确处理的非 Agent 消息，避免同一批重放时重复执行回答或通知。 */
  handled: string[];
}

/** 单账号状态；所有变更同步完成，取消后不会有异步文件任务迟到写回。 */
export class WechatState {
  /** 私有原子快照文件。 */
  private readonly file_path: string;
  /** 内存快照，与已提交文件一致。 */
  private state: WechatPrivateState;

  constructor(storage_path: string) {
    mkdirSync(storage_path, { recursive: true, mode: 0o700 });
    chmodSync(storage_path, 0o700);
    this.file_path = path.join(storage_path, "wechat-private.json");
    try {
      const stored: unknown = existsSync(this.file_path) ? JSON.parse(readFileSync(this.file_path, "utf8")) : { cursor: "", contexts: {}, handled: [] };
      if (!stored || typeof stored !== "object") throw new Error();
      const source = stored as WechatPrivateState;
      if (typeof source.cursor !== "string" || !source.contexts || typeof source.contexts !== "object" || Array.isArray(source.contexts)
        || Object.values(source.contexts).some((token) => typeof token !== "string")
        || !Array.isArray(source.handled) || source.handled.some((id) => typeof id !== "string")) throw new Error();
      this.state = source;
      if (existsSync(this.file_path)) chmodSync(this.file_path, 0o600);
    } catch { throw new Error("微信私有状态读取失败，请检查账号数据文件"); }
  }

  /** 读取当前可靠游标。 */
  get cursor(): string { return this.state.cursor; }

  /** 按账号目录和对端双重隔离回复令牌。 */
  context(peer_id: string): string | undefined { return this.state.contexts[this.peer_key(peer_id)]; }

  /** 保存回复令牌必须先于消息交给 Runtime，确保 Agent 立即回复时上下文已可用。 */
  save_context(peer_id: string, token: string): void {
    if (this.context(peer_id) === token) return;
    this.commit({ ...this.state, contexts: { ...this.state.contexts, [this.peer_key(peer_id)]: token } });
  }

  /** 只在整批消息成功接收或有明确处理结论后推进。 */
  save_cursor(cursor: string): void { if (cursor !== this.state.cursor) this.commit({ ...this.state, cursor }); }

  /** 特殊消息是否已有持久处理结论。 */
  is_handled(peer_id: string, message_id: string): boolean { return this.state.handled.includes(this.peer_key(JSON.stringify([peer_id, message_id]))); }

  /** 保留有界的最近处理记录；普通文本的可靠去重归 Messenger Inbox 所有。 */
  mark_handled(peer_id: string, message_id: string): void {
    if (!this.is_handled(peer_id, message_id)) this.commit({ ...this.state, handled: [...this.state.handled.slice(-1999), this.peer_key(JSON.stringify([peer_id, message_id]))] });
  }

  /** 固定长度文件内键，不保留可控路径片段。 */
  private peer_key(peer_id: string): string { return createHash("sha256").update(peer_id).digest("hex"); }

  /** 写入成功才替换内存，异常内容不进入错误消息。 */
  private commit(next: WechatPrivateState): void {
    const temporary_path = `${this.file_path}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary_path, JSON.stringify(next), { mode: 0o600, flag: "wx" });
      renameSync(temporary_path, this.file_path);
      this.state = next;
    } catch {
      try { unlinkSync(temporary_path); } catch { /* 临时文件可能尚未创建。 */ }
      throw new Error("微信私有状态保存失败，游标未推进");
    }
  }
}
