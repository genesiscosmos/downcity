/**
 * 本机 City 单聊投递。Agent 变量保存 FIFO 索引，正文独立落盘，历史写入后立即释放。
 * 同一 Session 仅串行到入队回执；已接收的请求按原身份恢复，失败项仅手动重试。
 */
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Agent, AgentVariableValue } from "@downcity/agent";
import type { AgentSessionPromptInput } from '@downcity/agent';
import type { ModelReference } from '@downcity/type';

/** 已校验的提交内容。恢复不能依赖编辑器或回退到另一个模型账号。 */
export interface ChatSubmission {
  /** 编辑器已转换的原始消息内容，保留附件和上下文的相对位置。 */
  query: AgentSessionPromptInput['query'];
  /** 受理前选定的模型。 */
  model: ModelReference;
  /** 受理时模型的账号绑定；无绑定时仍校验其缺省状态。 */
  binding_id?: string;
}

/** 消息地址由宿主核对；编辑器快照仅由提交方读取。 */
export interface ChatEntry {
  /** 所属 Agent 标识。 */ agent_id: string;
  /** 提交时的工作区标识。 */ workspace_id: string;
  /** 不可变会话标识。 */ session_id: string;
  /** 提交时的会话来源。 */ session_kind: string;
  /** 幂等请求标识。 */ request_id: string;
  /** 提交方的可恢复草稿，仅用于展示和手动重试，不参与执行。 */ input: Record<string, unknown>;
  /** 宿主收到新输入时的时间戳（毫秒）。 */ created_at: number;
  /** 未成功投递时的错误；有错误的消息只允许手动重试。 */ error?: string;
}

type Stored<Entry> = Entry & {
  /** 由宿主生成的正文文件标识，不接受外部路径。 */ payload_id?: string;
  /** 仅用于恢复，快照和失败通知不向界面传递此字段。 */ submission?: ChatSubmission;
};

const valid_id = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const inbox_key = "desktop.chat_inbox";

/** 仅解析索引，不把大附件送入数据库任务队列。 */
function entries_of<Entry extends ChatEntry>(value: AgentVariableValue | undefined): Stored<Entry>[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error("Invalid Chat inbox");
  return value as unknown as Stored<Entry>[];
}

/** 不同 Session 并发结算，CAS 防止旧回执覆盖新消息。 */
async function change_entries<Entry extends ChatEntry>(directory: string, agent: Agent, change: (entries: Stored<Entry>[]) => Stored<Entry>[]): Promise<void> {
  for (;;) {
    const previous = await agent.variables.get(inbox_key);
    const current = entries_of<Entry>(previous);
    const next = change(current);
    if (current === next) return;
    // IPC 保留的可选 undefined 字段不能写入 JSON 变量。
    const value = next.length ? JSON.parse(JSON.stringify(next)) : undefined;
    if (!await agent.variables.compare_exchange(inbox_key, previous, value)) continue;
    const retained = new Set(next.map(item => item.payload_id));
    for (const item of current) {
      if (item.payload_id && !retained.has(item.payload_id) && valid_id.test(item.payload_id)) {
        await rm(path.join(directory, item.payload_id), { force: true }).catch(() => undefined);
      }
    }
    return;
  }
}

/** 每个宿主一个投递器，提交前的身份和模型检查由宿主执行。 */
export class ChatInbox<Entry extends ChatEntry = ChatEntry> {
  private readonly recovery = new WeakMap<Agent, Promise<void>>();
  private readonly tails = new Map<string, Promise<void>>();
  private readonly pending = new Map<string, Promise<void>>();

  constructor(
    private readonly directory: (agent_id: string) => string,
    private readonly submit: (entry: Entry, persist: (submission: ChatSubmission) => Promise<void>, queued: () => void, saved?: ChatSubmission) => Promise<unknown>,
    private readonly failed: (entry: Entry) => void,
    private readonly can_restore: (entry: Stored<Entry>) => boolean = () => true,
  ) {}

  /** 仅从当前 Agent 的目录读取，索引与正文必须属于同一次投递。 */
  private async load(agent_id: string, item: Stored<Entry>): Promise<Stored<Entry>> {
    if (!item.payload_id) return item;
    if (!valid_id.test(item.payload_id)) throw new Error("Invalid Chat payload");
    const body = JSON.parse(await readFile(path.join(this.directory(agent_id), item.payload_id), "utf8"));
    if (body.agent_id !== agent_id || body.session_id !== item.session_id || body.request_id !== item.request_id
      || body.workspace_id !== item.workspace_id || body.session_kind !== item.session_kind) throw new Error("Chat payload mismatch");
    return { ...item, input: body.input, submission: body.submission };
  }

  /** 读取期间已完成的投递由后续历史快照覆盖。 */
  async snapshot(agent_id: string, read: (key: string) => Promise<AgentVariableValue | undefined>, session_id: string): Promise<Entry[]> {
    const result: Entry[] = [];
    for (const item of entries_of<Entry>(await read(inbox_key))) {
      if (item.agent_id !== agent_id || item.session_id !== session_id) continue;
      try { result.push(this.visible(await this.load(agent_id, item))); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT" || entries_of<Entry>(await read(inbox_key)).some(row => row.payload_id === item.payload_id)) throw error;
      }
    }
    return result;
  }

  private visible(entry: Stored<Entry>): Entry {
    const copy = { ...entry };
    delete copy.submission;
    delete copy.payload_id;
    return copy;
  }

  /** 启动与首条新消息共用一次读取；旧消息必须先占据 FIFO 的位置。 */
  resume(agent: Agent, blocks_ready?: Promise<void>): Promise<void> {
    const existing = this.recovery.get(agent);
    if (existing) return existing;
    const operation = this.restore(agent, blocks_ready).catch(error => {
      this.recovery.delete(agent);
      throw error;
    });
    this.recovery.set(agent, operation);
    return operation;
  }

  private async restore(agent: Agent, blocks_ready?: Promise<void>): Promise<void> {
    const rows = entries_of<Entry>(await agent.variables.get(inbox_key));
    // 首次恢复先于新投递，回收上次写文件与更新索引之间意外退出留下的正文。
    const directory = this.directory(agent.id);
    const files = await readdir(directory).catch(error => { if (error.code === "ENOENT") return []; throw error; });
    const live = new Set(rows.map(row => row.payload_id));
    for (const file of files) if (valid_id.test(file) && !live.has(file)) await rm(path.join(directory, file), { force: true });
    const entries = rows.filter(item => item.agent_id === agent.id && !item.error && (item.payload_id || this.can_restore(item)));
    if (!entries.length) return;
    await blocks_ready;
    // 只等待每条消息入队或拒收，确保启动后的新输入不会越过恢复队列。
    await Promise.allSettled(entries.map(entry => this.schedule(agent, entry, true)));
  }

  /** 归档或删除时同步移除宿主记录。 */
  async remove(agent: Agent, session_id: string): Promise<void> {
    await change_entries<Entry>(this.directory(agent.id), agent, items => items.some(item => item.session_id === session_id)
      ? items.filter(item => item.session_id !== session_id) : items);
  }

  /** 只等入队或拒收；直到投递结算前，重复请求共享同一回执。 */
  async send(agent: Agent, entry: Entry, submission: ChatSubmission, blocks_ready?: Promise<void>): Promise<void> {
    await this.resume(agent, blocks_ready);
    await this.schedule(agent, { ...entry, submission }, false);
  }

  private schedule(agent: Agent, entry: Stored<Entry>, recovering: boolean): Promise<void> {
    const session_key = JSON.stringify([agent.id, entry.session_id]);
    const key = JSON.stringify([session_key, entry.workspace_id, entry.session_kind, entry.request_id]);
    const existing = this.pending.get(key);
    if (existing) return existing;
    const prior = this.tails.get(session_key) ?? Promise.resolve();
    const receipt = prior.then(() => new Promise<void>((resolve, reject) => {
      void this.deliver(agent, entry, recovering, resolve).catch(reject).finally(() => this.pending.delete(key));
    }));
    this.pending.set(key, receipt);
    const tail = receipt.catch(() => undefined);
    this.tails.set(session_key, tail);
    void tail.then(() => { if (this.tails.get(session_key) === tail) this.tails.delete(session_key); });
    return receipt;
  }

  private async deliver(agent: Agent, entry: Stored<Entry>, persisted: boolean, queued: () => void): Promise<void> {
    const matches = (item: Entry) => item.session_id === entry.session_id && item.request_id === entry.request_id
      && item.workspace_id === entry.workspace_id && item.session_kind === entry.session_kind;
    const persist = async (submission: ChatSubmission) => {
      if (persisted) return;
      const directory = this.directory(agent.id);
      const payload_id = randomUUID();
      const file = path.join(directory, payload_id);
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await writeFile(file, JSON.stringify({ ...entry, submission }), { flag: "wx", mode: 0o600, flush: true });
      const index = { ...entry, input: {}, payload_id };
      delete index.submission;
      await change_entries<Entry>(directory, agent, items => [...items.filter(item => !matches(item)), index]);
      persisted = true;
    };
    try {
      if (persisted) entry = await this.load(agent.id, entry);
      await this.submit(this.visible(entry), persist, queued, entry.submission);
    } catch (reason) {
      // 既有历史的中断不允许恢复未知副作用，也不允许把它标成未发送。
      if (!(reason instanceof Error && "code" in reason && reason.code === "session_interrupted")) {
        if (persisted) {
          const failure = { ...this.visible(entry), error: "Delivery failed" };
          try { await change_entries<Entry>(this.directory(agent.id), agent, items => items.map(item => matches(item) ? { ...item, error: failure.error } : item)); }
          finally { this.failed(failure); }
        }
        throw reason;
      }
    }
    queued(); // 幂等命中没有新的 FIFO 事件。
    await change_entries<Entry>(this.directory(agent.id), agent, items => items.filter(item => !matches(item)))
      .catch(error => console.error("Chat inbox cleanup failed", error));
  }
}
