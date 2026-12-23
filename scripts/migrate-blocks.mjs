/**
 * 对已停写的本地 City 生成独立 Blocks 副本。原根保留为回退点，拒绝目录合并。
 * 未完成的输出始终带启动门禁；更正源数据后须指定新的空目标重试。
 */
import fs from "node:fs";
import path from "node:path";
import { load_layout_runtime } from "./lib/data-layout-runtime.mjs";
import { convert_copy } from "./lib/block-migration.mjs";

const [flag, source, destination, ...extra] = process.argv.slice(2);
if (flag !== "--offline" || !source || !destination || extra.length) {
  throw new Error("Usage: node scripts/migrate-blocks.mjs --offline SOURCE NEW_SIBLING");
}
const root = fs.realpathSync(source);
const output = path.resolve(destination);
if (path.dirname(root) !== fs.realpathSync(path.dirname(output)) || root === path.dirname(root)) throw new Error("sibling_required");
if (!fs.lstatSync(path.join(root, "powers"), { throwIfNoEntry: false })?.isDirectory()) throw new Error("powers_directory_required");
const runtime = await load_layout_runtime();
const lease = runtime.RootLease.acquire_write(root);
try {
  if (fs.lstatSync(path.join(root, "block-conversion.pending"), { throwIfNoEntry: false })) throw new Error("incomplete_source");
  runtime.assert_shared_data_layout(root, "powers");
  fs.mkdirSync(output, { mode: 0o700 });
  const pending = path.join(output, "block-conversion.pending");
  fs.writeFileSync(pending, "incomplete", { flag: "wx", mode: 0o600 });
  for (const name of fs.readdirSync(root)) {
    // 协调数据库绑定源根身份；运行期进程和套接字不能复制到新根。
    if (name === "runtimes") continue;
    fs.cpSync(path.join(root, name), path.join(output, name), {
      recursive: true, verbatimSymlinks: true, preserveTimestamps: true, force: false, errorOnExist: true,
    });
  }
  convert_copy(output);
  runtime.assert_shared_data_layout(output, "blocks");
  fs.unlinkSync(pending);
  console.log("Blocks copy ready. Original data retained.");
} finally { lease.release(); }
