/**
 * GroupSession 的本地 metadata、消息 JSONL 与附件存储。
 *
 * 持久读取严格验证 metadata v2 和记录自身的归属；只有新建空目录可创建记录。
 * 初始化通过门禁后恢复消息摘要和崩溃尾行，读取本身不做版本转换或补造身份。
 * 活动/归档目录由集合层选择，数据视图不改变永久 Session 标识。
 */

import { decode_utf8 } from "@downcity/type/workspace";
import { LocalSessionAttachmentStore } from "../../session/storage/LocalSessionAttachmentStore.js";
import type { SessionFileContent } from "@downcity/type";
import { public_group_message } from "../GroupPublicMessage.js";
import { read_group_message_page } from "@/group/storage/GroupMessagePage.js";
import { assert_group_session_metadata } from "@/group/storage/GroupSessionMetadata.js";
import type { FileSystem } from "@downcity/type";
import type { GroupMessage } from "@/types/group/Group.js";
import type {
  GroupSessionDataStore,
  GroupSessionHistoryMeta,
  GroupMessagePage,
  GroupMessagePageInput,
} from "@/types/group/GroupSessionStore.js";

/** 单个 GroupSession 的本地文件存储。 */
export class LocalGroupSessionDataStore implements GroupSessionDataStore {
  readonly session_id: string;
  private readonly attachments: LocalSessionAttachmentStore;
  private readonly files: FileSystem;
  private readonly group_id: string;
  private readonly session_root_path: string;
  private readonly metadata_file_path: string;
  private readonly messages_file_path: string;
  private readonly transaction_lock_path: string;

  constructor(options: {
    /** 当前 Group StorageScope 文件能力。 */
    files: FileSystem;
    /** 当前 Group StorageScope 根路径。 */
    storage_root_path: string;
    /** 当前 GroupSession 标识。 */
    session_id: string;
    /** 所属 Group 标识。 */
    group_id: string;
    /**
     * 当前 Session 所在的存储区。
     *
     * 默认 `active`（`sessions/`）；归档后的 Session 住在 `archived-sessions/`。
     * 区由调用方给而不是在这里判断：DataStore 只负责“某个目录里的一个 Session”，
     * 该在哪个区是集合层的事。
     */
    area?: "active" | "archived";
  }) {
    this.files = options.files;
    this.group_id = options.group_id;
    if (typeof this.group_id !== "string" || !this.group_id.trim()) {
      throw new Error("GroupSession store requires a non-empty group_id");
    }
    this.session_id = String(options.session_id || "").trim();
    if (!this.session_id) throw new Error("GroupSession store requires a non-empty session_id");
    this.session_root_path = this.files.resolve_path(
      options.storage_root_path,
      options.area === "archived" ? "archived-sessions" : "sessions",
      encodeURIComponent(this.session_id),
    );
    this.attachments = new LocalSessionAttachmentStore({ files: this.files,
      attachments_dir_path: this.files.resolve_path(this.session_root_path, "attachments") });
    this.metadata_file_path = this.files.resolve_path(this.session_root_path, "meta.json");
    this.messages_file_path = this.files.resolve_path(this.session_root_path, "messages.jsonl");
    this.transaction_lock_path = this.files.resolve_path(this.session_root_path, ".lock");
  }

  /** 将原件存入随群会话一起归档的独立目录。 */
  async save_attachment(file: SessionFileContent): Promise<string> {
    return this.attachments.persist_data_url({ data_url: file.url, media_type: file.media_type, filename: file.filename });
  }

  /** 仅允许读取由本群会话创建的附件。 */
  async read_attachment(file: SessionFileContent): Promise<string> {
    if (!this.attachments.owns_local_file(file.url)) throw new Error("Invalid group attachment");
    // 本机存储通过同一文件描述符分段读取，沿用文件系统的路径与符号链接检查。
    const bytes = this.files.with_file_reader
      ? await this.files.with_file_reader(file.url, async reader => {
          const chunks: Uint8Array[] = [];
          for (let offset = 0; offset < reader.size; offset += 65536) {
            chunks.push(await reader.read(offset, Math.min(65536, reader.size - offset)));
          }
          return Buffer.concat(chunks);
        })
      : await this.files.read_file(file.url);
    return `data:${file.media_type};base64,${bytes.toString("base64")}`;
  }

  /** 初始化当前 GroupSession 目录与 metadata。 */
  async initialize(): Promise<void> {
    await this.files.ensure_directory(this.session_root_path);
    await this.files.with_file_lock(this.transaction_lock_path, async () => {
      if (!(await this.files.path_exists(this.metadata_file_path))) {
        await this.assert_empty_session_unlocked();
        await this.write_metadata_unlocked(this.create_initial_metadata());
      }
      // 先验证持久身份和格式，旧格式或损坏记录不得进入日志修复。
      await this.repair_metadata_unlocked();
    });
  }

  /** 读取完整共享消息历史。 */
  async list_messages(): Promise<GroupMessage[]> {
    const metadata = await this.read_metadata_unlocked();
    if (metadata.message_count > 0 && !(await this.files.path_exists(this.messages_file_path))) {
      throw new Error("group_session_messages_not_found");
    }
    return (await this.read_messages()).map((record, index) => public_group_message(this.session_id, { ...record, sequence: index + 1 }, record.body?.revision));
  }

  /** 在同一提交快照内倒读消息与阅读状态；不触发全量修复或运行态恢复。 */
  async list_messages_page(input: GroupMessagePageInput = {}): Promise<GroupMessagePage> {
    return this.files.with_file_lock(this.transaction_lock_path, () => this.read_messages_page_readonly(input));
  }

  /** 调用者已串行化目录操作或持有事务锁；归档预览不创建锁文件或空目录。 */
  async read_messages_page_readonly(input: GroupMessagePageInput = {}): Promise<GroupMessagePage> {
    if (input.limit !== undefined && (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 100)) throw new Error("Invalid Group message page limit");
    const metadata = await this.read_metadata_unlocked();
    if (!(await this.files.path_exists(this.messages_file_path))) {
      if (metadata.message_count > 0) throw new Error("group_session_messages_not_found");
      if (input.before) throw new Error("Invalid Group message cursor");
      return { messages: [], has_more: false, read_message_ids: [] };
    }
    const page = await read_group_message_page(this.files, this.messages_file_path, this.group_id, this.session_id, metadata.message_count, input);
    const pending_ids = new Set(metadata.pending_message_ids ?? []);
    const dispatched_ids = new Set(metadata.dispatched_pending_message_ids ?? []);
    const read_message_ids = page.messages.filter(message => message.sender_type === "user" &&
      (!pending_ids.has(message.id) || dispatched_ids.has(message.id))).map(message => message.id);
    return { ...page, read_message_ids };
  }

  /** 追加一条消息并更新 metadata。 */
  async append_message(message: GroupMessage): Promise<void> {
    if (message.group_id !== this.group_id) {
      throw new Error(`GroupSession message belongs to another Group: ${this.session_id}`);
    }
    await this.initialize();
    await this.files.with_file_lock(this.transaction_lock_path, async () => {
      const metadata = await this.read_metadata_unlocked();
      const next_metadata = {
        ...metadata,
        updated_at: message.created_at,
        message_count: metadata.message_count + 1,
        preview_text: message.text,
        // 用户输入与待消费标记原子提交，分页不能在后续 checkpoint 前误判为已读。
        ...(message.sender_type === "user" ? { pending_message_ids: [...new Set([...(metadata.pending_message_ids ?? []), message.id])] } : {}),
      };
      assert_group_session_metadata(next_metadata, this.session_id, this.group_id);
      await this.files.append_file(this.messages_file_path, `${JSON.stringify(message)}\n`);
      await this.write_metadata_unlocked(next_metadata);
    });
  }

  /** 读取当前 metadata。 */
  async read_metadata(): Promise<GroupSessionHistoryMeta> {
    return await this.read_metadata_unlocked();
  }

  /** 列表内容摘要只倒读最后一条消息；标题/配置元数据不能推进内容时间。 */
  async read_content_metadata(): Promise<GroupSessionHistoryMeta> {
    return await this.files.with_file_lock(this.transaction_lock_path, async () => {
      const metadata = await this.read_metadata_unlocked();
      if (metadata.message_count === 0) return { ...metadata, updated_at: 0 };
      const page = await read_group_message_page(this.files, this.messages_file_path, this.group_id, this.session_id, metadata.message_count, { limit: 1 });
      const activity_at = page.messages.at(-1)?.created_at;
      if (activity_at === undefined) throw new Error("group_session_messages_not_found");
      return { ...metadata, updated_at: activity_at };
    });
  }

  /** 精确只读元数据；缺失、旧格式或损坏明确失败，禁止创建或修复数据。 */
  async read_metadata_readonly(): Promise<GroupSessionHistoryMeta> {
    return await this.read_metadata_unlocked();
  }

  /** 读取原子提交的 metadata 快照；不创建目录、取写锁或修复记录。 */
  private async read_metadata_unlocked(): Promise<GroupSessionHistoryMeta> {
    if (!(await this.files.path_exists(this.metadata_file_path))) {
      throw new Error("group_session_metadata_not_found");
    }
    const metadata: unknown = JSON.parse(
      decode_utf8(await this.files.read_file(this.metadata_file_path)),
    );
    assert_group_session_metadata(metadata, this.session_id, this.group_id);
    return metadata;
  }

  /** 仅允许全新空目录创建 metadata，已有日志、调度或其他文件均不能作为空会话覆盖。 */
  private async assert_empty_session_unlocked(): Promise<void> {
    if (!(await this.files.path_exists(this.session_root_path))) return;
    const entries = await this.files.read_directory(this.session_root_path);
    if (entries.some((entry) => entry.name !== ".lock")) {
      throw new Error("group_session_metadata_not_found");
    }
  }

  /** 原子写入当前 metadata。 */
  async write_metadata(metadata: GroupSessionHistoryMeta): Promise<void> {
    await this.files.with_file_lock(this.transaction_lock_path, async () => {
      if (await this.files.path_exists(this.metadata_file_path)) {
        await this.read_metadata_unlocked();
      } else {
        await this.assert_empty_session_unlocked();
      }
      await this.write_metadata_unlocked(metadata);
    });
  }

  /** 在调用方已经持有事务锁时写入 metadata。 */
  private async write_metadata_unlocked(metadata: GroupSessionHistoryMeta): Promise<void> {
    assert_group_session_metadata(metadata, this.session_id, this.group_id);
    await this.files.ensure_directory(this.session_root_path);
    await this.files.write_file_atomically(
      this.metadata_file_path,
      `${JSON.stringify(metadata, null, 2)}\n`,
    );
  }

  /** 在文件锁内合并 metadata，避免消息追加和成员映射互相覆盖。 */
  async update_metadata(patch: Partial<GroupSessionHistoryMeta>): Promise<GroupSessionHistoryMeta> {
    await this.initialize();
    return await this.files.with_file_lock(this.transaction_lock_path, async () => {
      const next_metadata = {
        ...(await this.read_metadata_unlocked()),
        ...patch,
      };
      await this.write_metadata_unlocked(next_metadata);
      return next_metadata;
    });
  }

  /** 校验消息日志并由真实消息重建可恢复的摘要字段。 */
  private async repair_metadata_unlocked(): Promise<void> {
    const metadata = await this.read_metadata_unlocked();
    if (metadata.message_count > 0 && !(await this.files.path_exists(this.messages_file_path))) {
      throw new Error("group_session_messages_not_found");
    }
    const messages = await this.read_messages(true);
    const first_message = messages[0];
    const last_message = messages[messages.length - 1];
    await this.write_metadata_unlocked({
      ...metadata,
      created_at: first_message?.created_at ?? metadata.created_at,
      updated_at: last_message?.created_at ?? metadata.updated_at,
      message_count: messages.length,
      ...(last_message?.text ? { preview_text: last_message.text } : {}),
    });
  }

  /** 读取 JSONL；仅允许自动修复文件尾部不完整的一行。 */
  private async read_messages(repair_tail = false): Promise<GroupMessage[]> {
    if (!(await this.files.path_exists(this.messages_file_path))) return [];
    const content = decode_utf8(await this.files.read_file(this.messages_file_path));
    const lines = content.split("\n");
    const messages: GroupMessage[] = [];
    for (let line_index = 0; line_index < lines.length; line_index += 1) {
      const line = lines[line_index];
      if (!line.trim()) continue;
      let message: GroupMessage;
      try {
        message = JSON.parse(line) as GroupMessage;
      } catch (error) {
        const is_tail = lines.slice(line_index + 1).every((item) => !item.trim());
        if (!repair_tail || !is_tail) throw error;
        const repaired_content = messages.map((item) => JSON.stringify(item)).join("\n");
        await this.files.write_file_atomically(this.messages_file_path, repaired_content ? `${repaired_content}\n` : "");
        break;
      }
      if (message.group_id !== this.group_id) {
        throw new Error(`GroupSession message belongs to another Group: ${this.session_id}`);
      }
      messages.push(message);
    }
    return messages;
  }


  private create_initial_metadata(): GroupSessionHistoryMeta {
    const created_at = Date.now();
    return {
      v: 2,
      session_id: this.session_id,
      group_id: this.group_id,
      created_at,
      updated_at: created_at,
      message_count: 0,
    };
  }
}
