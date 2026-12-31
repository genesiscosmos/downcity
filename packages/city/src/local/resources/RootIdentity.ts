/** 本机管理连接和宿主共用的目录身份计算；只解析路径，不打开数据库或获取租约。 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { resolve_local_root_path } from "../runtime/LocalPaths.js";
import { is_missing_file } from "./ResourceError.js";

/** 在不创建目录的前提下解析 root，现有路径通过 realpath 消除别名。 */
export function resolve_resource_root(input?: string): string {
  const root_path = resolve_local_root_path(input);
  try { return fs.realpathSync(root_path); }
  catch (error) {
    if (!is_missing_file(error)) throw error;
    const parent_path = path.dirname(root_path);
    return parent_path === root_path ? root_path : path.join(resolve_resource_root(parent_path), path.basename(root_path));
  }
}

/** root 身份绑定规范路径，不能拿另一目录的管理地址执行请求。 */
export function get_root_identity(root_path: string): string {
  return createHash("sha256").update(resolve_resource_root(root_path)).digest("hex");
}
