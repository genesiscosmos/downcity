/** CLI 附件边界。上传只携带文件名和内容，下载只使用用户明确指定的本机新文件。 */
import type { CitySession } from '@downcity/city';
import { createReadStream } from 'node:fs';
import { stat, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';

/** 编码前限制累计读取量；目标 City 仍按自身的传输及附件限制校验。 */
export async function read_session_files(paths: string[], signal: AbortSignal) {
  const files: Parameters<CitySession['send_files']>[1] = [];
  if (paths.length > 8) throw new Error('Too many attachments');
  let remaining = 180 * 1024;
  for (const path of paths) {
    const info = await stat(path);
    if (!info.isFile() || !info.size || info.size > remaining) throw new Error('Invalid attachment');
    const chunks: Buffer[] = [];
    for await (const chunk of createReadStream(path, { signal })) {
      remaining -= chunk.length;
      if (remaining < 0) throw new Error('Attachment too large');
      chunks.push(chunk);
    }
    if (!chunks.length) throw new Error('Empty attachment');
    files.push({ name: basename(path), content_base64: Buffer.concat(chunks).toString('base64') });
  }
  return files;
}

/** 拒绝宽松解码可能忽略的非法输入；独占创建同时拒绝已有文件和末级符号链接。 */
export async function save_session_file(output: string, content_base64: string) {
  if (typeof content_base64 !== 'string') throw new Error('Invalid attachment');
  const bytes = Buffer.from(content_base64, 'base64');
  if (bytes.toString('base64') !== content_base64) throw new Error('Invalid attachment');
  await writeFile(output, bytes, { flag: 'wx', mode: 0o600 });
  return { output, bytes: bytes.length };
}
