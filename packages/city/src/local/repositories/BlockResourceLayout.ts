/** 本地资源型内置 Block 的持久化布局。配置仓库与离线布局检查使用同一份声明。 */
export const block_resource_layout = new Map([
  ["skills", { config: "block.toml", directories: ["skills"] }],
  ["mcp", { config: "block.toml", directories: ["servers", "auth"] }],
]);
