/**
 * 出站附件在调用方执行上下文中读取并快照，Worker 仅消费私有快照和 URL。
 * 读取完全委托 Workspace 的 bounded read：本地挂载、sandbox 和 SSH 使用既有文件策略。
 */
import { prepare_wechat_voice } from "../channels/wechat/WechatVoice.js";
import { QQ_UPLOAD_LIMIT, validate_qq_content } from "../channels/qq/QqTarget.js";
import path from "node:path";
import { randomUUID } from "node:crypto";
import fs from "fs-extra";
import type { PowerWorkspaceHandle } from "@downcity/city/power";
import type { MessengerContentBlock, MessengerOutboundTarget } from "../types/MessengerContent.js";
import type { MessengerProvider } from "../types/MessengerAccount.js";

/** 复用 Workspace 受控资源读取的单文件上限，不绕过读取端口。 */
export const MESSENGER_ATTACHMENT_MAX_BYTES = 8 * 1024 * 1024;

/** 入队前拒绝平台明确不支持的目标与来源，避免已发送正文后才发现附件不可用。 */
export function validate_messenger_outbound(provider: MessengerProvider, target: MessengerOutboundTarget, content: MessengerContentBlock[] = []): void {
  if (provider === "qq") {
    if (target.thread_id) throw new Error("QQ does not support thread_id");
    validate_qq_content(target.chat_id, content);
  }
  if (provider === "wechat") {
    if (target.thread_id) throw new Error("微信不支持 Thread/Topic");
    if (content.some(block => block.type !== "text" && /^https?:\/\//i.test(block.source.trim()))) {
      throw new Error("微信附件需要当前 Workspace 中的本地文件");
    }
  }
  if (provider === "telegram" && target.thread_id
    && (!/^[1-9]\d*$/.test(target.thread_id) || !Number.isSafeInteger(Number(target.thread_id)))) {
    throw new Error("Telegram thread_id must be a positive safe integer");
  }
  if (provider === "telegram" && content.some(block => block.type !== "text" && (block.caption?.length ?? 0) > 1024)) {
    throw new Error("Telegram attachment captions must not exceed 1024 characters");
  }
  if (provider === "feishu" && target.thread_id) throw new Error("Feishu thread targets are not supported");
  if (provider === "feishu" && content.some(block => block.type !== "text" && /^https?:\/\//i.test(block.source))) {
    throw new Error("Feishu attachments require a local file in the calling Workspace");
  }
}

/** 仅向 Worker 暴露 Messenger 自有出站附件目录。 */
export function messenger_outbound_files_root(storage_path: string): string {
  return path.join(storage_path, "outbound-files");
}

/** 在一个独立目录中固定本次调用的本地字节；入队失败由调用方清理目录。 */
export async function stage_messenger_content(input: {
  /** 目标平台决定附件读取上限。 */
  provider?: MessengerProvider;
  /** 调用方声明的原始有序内容。 */
  content: MessengerContentBlock[];
  /** 发起本次调用的 Workspace，绝不从外部目标查找。 */
  workspace?: PowerWorkspaceHandle;
  /** Messenger City 私有存储目录。 */
  storage_path: string;
  /** 本次执行的取消信号。 */
  abort_signal?: AbortSignal;
}): Promise<{ /** 快照后的有序内容。 */ content: MessengerContentBlock[]; /** 有本地文件时创建的私有目录。 */ staging_path?: string }> {
  const content: MessengerContentBlock[] = [];
  let staging_path: string | undefined;
  try {
    for (const block of input.content) {
      input.abort_signal?.throwIfAborted();
      if (block.type === "text") { content.push({ ...block }); continue; }
      const source = block.source.trim();
      if (/^https?:\/\//i.test(source)) {
        const url = new URL(source);
        if (url.username || url.password) throw new Error("Attachment URLs must not contain credentials");
        content.push({ ...block, source: url.href });
        continue;
      }
      if (!input.workspace) throw new Error("Local attachments require the calling Session Workspace");
      const limit = input.provider === "qq" ? QQ_UPLOAD_LIMIT : MESSENGER_ATTACHMENT_MAX_BYTES;
      let bytes = await input.workspace.read_file(source, limit, input.abort_signal);
      if (input.provider === "qq" && (!bytes.length || bytes.length > limit)) throw new Error("QQ file must be nonempty and at most 5 MiB");
      if (input.provider === "wechat" && (!bytes.length || bytes.length > limit)) throw new Error("微信附件不能为空或超过 8 MiB");
      // 微信消息一旦进入投递阶段就可能需要人工核对。编码错误应在入队前返回，快照直接保存 SILK。
      if (input.provider === "wechat" && block.type === "voice") {
        bytes = (await prepare_wechat_voice(Buffer.from(bytes))).data;
        input.abort_signal?.throwIfAborted();
      }
      if (!staging_path) {
        staging_path = path.join(messenger_outbound_files_root(input.storage_path), randomUUID());
        await fs.ensureDir(staging_path, { mode: 0o700 });
      }
      // 保留可识别文件名与扩展名，不把调用方路径用于宿主文件读取。
      const filename = path.posix.basename(source.replaceAll("\\", "/")).replace(/[^\w.\-()@\u4e00-\u9fff]+/g, "_").slice(-160) || "attachment.bin";
      const destination = path.join(staging_path, `${content.length}-${filename}`);
      await fs.writeFile(destination, bytes, { mode: 0o600, flag: "wx" });
      content.push({ ...block, source: destination });
    }
    input.abort_signal?.throwIfAborted();
    return { content, ...(staging_path ? { staging_path } : {}) };
  } catch (error) {
    if (staging_path) await fs.remove(staging_path);
    throw error;
  }
}

/** 投递完成后释放附件快照；失败记录保留快照供人工重试。 */
export async function remove_messenger_content_files(storage_path: string, content: MessengerContentBlock[]): Promise<void> {
  const root = messenger_outbound_files_root(storage_path);
  const directories = new Set<string>();
  for (const block of content) {
    if (block.type === "text" || /^https?:\/\//i.test(block.source)) continue;
    const relative_path = path.relative(root, block.source);
    // 仅清理本模块创建的 UUID 子目录，不接受任意 Outbox 路径作为删除目标。
    const directory = relative_path.split(path.sep)[0] || "";
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(directory)
      && relative_path.split(path.sep).length === 2) directories.add(path.join(root, directory));
  }
  await Promise.all([...directories].map(directory => fs.remove(directory)));
}
