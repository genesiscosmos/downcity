/** 入站附件在 Messenger 暂存到 Turn 成功完成。Inbox 只保存随机标识及展示字段，
 * 提交时使用 Data URL 让 Session 创建自己拥有的附件，重试不依赖平台临时下载地址。 */
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile, unlink } from "node:fs/promises";
import path from "node:path";
import type { BlockSessionPromptContent } from "@downcity/city/block";

/** 只允许 Messenger 生成的单层键作为文件名。 */
export interface InboundFile {
  /** 私有临时文件标识，与外部文件名无关。 */
  id: string;
  /** 在会话中显示的原始文件名，不用于访问磁盘。 */
  filename: string;
  /** 经过规范化的 MIME 值，用于传入 Session。 */
  media_type: string;
}

function file_path(root: string, id: string): string {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error("Invalid Messenger attachment ID");
  return path.join(root, "inbound-files", id);
}

/** 受控创建，文件名、媒体类型均不参与路径拼接。 */
export async function save_inbound_file(root: string, filename: string, media_type: string, bytes: Buffer): Promise<InboundFile> {
  const id = randomUUID();
  const destination = file_path(root, id);
  await mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
  await writeFile(destination, bytes, { flag: "wx", mode: 0o600 });
  return { id, filename, media_type };
}

/** 只在向目标 Session 交付时读取，避免大块 base64 驻留于 Inbox。 */
export async function inbound_file_parts(root: string, files: InboundFile[] = []): Promise<BlockSessionPromptContent[]> {
  return Promise.all(files.map(async ({ id, filename, media_type }) => {
    const data = await readFile(file_path(root, id), "base64");
    return { type: "file" as const, filename, media_type, url: `data:${media_type};base64,${data}` };
  }));
}

/** 已交付或重复收到的临时文件可以释放；清理失败不改变消息投递结果。 */
export async function release_inbound_files(root: string, files: InboundFile[] = []): Promise<void> {
  await Promise.allSettled(files.map(async file => unlink(file_path(root, file.id))));
}
