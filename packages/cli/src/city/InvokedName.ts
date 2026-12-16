/**
 * 解析当前执行命令的名称。
 *
 * 关键点（中文）
 * - 同一个二进制文件同时作为 `downcity` 与 `city` 暴露给操作系统。
 * - 根据 `process.argv[1]` 的 basename 决定对外显示的程序名，保证 help/version 与调用方式一致。
 */
export function resolve_invoked_name(): string {
  const entry = process.argv[1]?.replace(/\\/g, "/").split("/").pop();
  return entry === "city" || entry === "city.js" ? "city" : "downcity";
}
