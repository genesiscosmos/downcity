/** 原生工程可直接引用的公开 City 入口。声明检查和已批准模块装载共用同一映射。 */
export const native_modules = {
  "@downcity/city/block": "block/index",
  "@downcity/city/http": "http/OutboundHttp",
  "@downcity/city/sqlite": "local/database/LocalDatabase",
} as const;
