/** 附件转换只重写已拥有的文件引用；原文/外部URL保持原样。复制后逐文件核对摘要。 */
import fs from "node:fs";
import path from "node:path";
import { createHash as create_hash } from "node:crypto";
import { fileURLToPath as file_url_to_path } from "node:url";

export function file_hash(filename) {
  const hash = create_hash("sha256");
  const fd = fs.openSync(filename, "r");
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  try { for (;;) { const length = fs.readSync(fd, buffer, 0, buffer.length, null); if (!length) break; hash.update(buffer.subarray(0, length)); } }
  finally { fs.closeSync(fd); }
  return hash.digest("hex");
}
/** stage与最终地址分离，发布后canonical不指向临时目录。 */
export function attachment_copier(root_path, stage, receipt) {
  const seen = new Map();
  return function rewrite(value, work_id) {
    if (Array.isArray(value)) return value.map(item => rewrite(item, work_id));
    if (!value || typeof value !== "object") return value;
    const copied = Object.fromEntries(Object.entries(value).map(([key, child]) => [key, rewrite(child, work_id)]));
    if (copied.type !== "file" || typeof copied.url !== "string") return copied;
    let filename = copied.url;
    try { if (filename.startsWith("file:")) filename = file_url_to_path(filename); } catch { return copied; }
    if (!path.isAbsolute(filename)) return copied;
    const relative = path.relative(root_path, filename);
    if (relative.startsWith("..") || path.isAbsolute(relative) || !/^(agents|workspaces)\//u.test(relative)) return copied;
    const key = `${work_id}:${filename}`;
    if (seen.has(key)) return { ...copied, url: seen.get(key) };
    if (!fs.existsSync(filename)) { receipt.missing_attachments.push({ work_id, source: relative }); seen.set(key, copied.url); return copied; }
    if (fs.lstatSync(filename).isSymbolicLink() || !fs.statSync(filename).isFile()) throw new Error("work_conversion_attachment_not_regular");
    const real = fs.realpathSync(filename);
    if (!real.startsWith(`${fs.realpathSync(root_path)}${path.sep}`)) throw new Error("work_conversion_attachment_outside_root");
    const sha256 = file_hash(filename);
    const basename = path.basename(filename).replace(/[^\p{L}\p{N}._-]/gu, "_").slice(-100);
    const relative_target = path.join(work_id, "attachments", `${sha256}-${basename}`);
    const destination = path.join(stage, relative_target);
    fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
    if (!fs.existsSync(destination)) fs.copyFileSync(filename, destination, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(destination, 0o600);
    if (file_hash(destination) !== sha256) throw new Error("work_conversion_attachment_digest_mismatch");
    const target = path.join(root_path, "works", relative_target);
    receipt.attachments.push({ work_id, source: relative, target: relative_target, sha256, bytes: fs.statSync(filename).size });
    seen.set(key, target);
    return { ...copied, url: target };
  };
}
