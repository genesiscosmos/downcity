/**
 * 代码项目Power作者入口。项目只导出一个能力对象或配置函数；
 * 管理器与持久仓储属于 local 宿主面，不暴露给项目执行上下文。
 */
export { PowerSourceConfigurationRequest } from "./local/powers/PowerSourceConfiguration.js";
export type { PowerSourceEntry, PowerSourceContext, PowerSourceAgentDefinition, PowerSourceDowntown, PowerSourceConfigurationField, SourcePowerDefinition } from "./local/types/PowerModule.js";
