/** Messenger SQLite 查询行与入站幂等写入结果的内部存储类型。 */
import type { MessengerInboxRecord } from "./MessengerReliability.js";

/** SQLite 返回的列名到原始值的映射，由各记录转换函数校验。 */
export type SqlRow = Record<string, unknown>;

/** 一次入站幂等写入的实际数据库结果。 */
export interface MessengerInboundInsertResult {
  /** 三段平台身份对应的持久化记录，重复写入时返回已有记录。 */
  record: MessengerInboxRecord;
  /** 当前调用是否成功新增记录；同账号同聊天的重复消息返回 false。 */
  inserted: boolean;
}
