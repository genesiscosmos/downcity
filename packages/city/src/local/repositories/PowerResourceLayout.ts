/** 本地资源型内置 Power 的持久化布局。配置仓库与离线布局检查使用同一份声明。 */
export const power_resource_layout = new Map([
  ["skills", { config: "power.toml", directories: ["skills"] }],
  ["mcp", { config: "power.toml", directories: ["servers", "auth"] }],
]);
