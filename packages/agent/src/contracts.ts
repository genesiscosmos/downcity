/** 供 Block 等外部调用方使用的纯类型入口，不导出 Agent、会话执行器或存储实现。 */
export type { BlockActionRef } from "./types/agent/AgentHook.js";
export type { SessionExecutionProfile, SessionExecutionProfileReference } from "./types/agent/SessionExecutionProfile.js";
export type { SessionWorkContract } from "./types/agent/SessionWork.js";
export type { GroupEvent } from "./types/group/GroupEvent.js";
export type { SessionText, SessionTextRead, SessionTextPage, SessionTextPageInput } from "./types/store/SessionText.js";
