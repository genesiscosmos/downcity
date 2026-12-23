/**
 * 代码项目Block作者入口。项目只导出一个能力对象或配置函数；
 * 管理器与持久仓储属于 local 宿主面，不暴露给项目执行上下文。
 */
export { BlockSourceConfigurationRequest } from "./local/blocks/BlockSourceConfiguration.js";
export type { BlockSourceEntry, BlockSourceContext, BlockSourceAgentDefinition, BlockSourceDowntown, BlockSourceConfigurationField, SourceBlockDefinition } from "./local/types/BlockModule.js";
