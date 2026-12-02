/** 不包含异常消息、堆栈或业务参数的有界日志异常树。 */
import type { ModelError } from "@downcity/type";

export type SafeErrorDiagnostic = {
  /** 固定白名单异常类型；未知对象使用 UnknownError。 */
  name: string;
  /** 固定白名单领域、模型或 Node 错误代码；未知时省略。 */
  code?: string;
  /** 固定白名单执行或收尾阶段。 */
  phase?: string;
  /** 经模型协议校验的超时阶段，不复制错误说明。 */
  timeout_phase?: ModelError["timeout_phase"];
  /** 经白名单校验的步骤时限原因，与 timeout_ms 成对保留。 */
  step_timeout_reason?: ModelError["step_timeout_reason"];
  /** 实际配置的步骤墙钟上限，单位毫秒，经过模型协议范围校验。 */
  timeout_ms?: number;
  /** SQLite 数字扩展码，不包含数据库消息。 */
  sqlite_code?: number;
  /** 安全异常的原始原因，最多保留六层。 */
  cause?: SafeErrorDiagnostic;
  /** 收尾失败的独立原因，不替换原始原因。 */
  secondary_error?: SafeErrorDiagnostic;
  /** 聚合失败的前八项；不复制任意对象字段。 */
  errors?: SafeErrorDiagnostic[];
  /** 达到深度、项数上限或遇到循环引用时为 true。 */
  truncated?: boolean;
};
