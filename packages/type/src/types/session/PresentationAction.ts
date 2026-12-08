/** Presentation 真人操作协议：canonical 数据、模型与宿主共享严格的有界 schema。 */
import { validate_session_view_content } from "./SessionViewContent.js";
import type { JsonObject, JsonValue } from "../json/Json.js";

/** 一次点击明确提交的输入；不会自动包含全部本地状态。 */
export interface PresentationActionPayload {
  /** @ToAssistant 显式提供的 JSON context，独立于表单保存。 */
  context?: JsonValue;
  /** 当前命名表单的字段快照；表单外操作省略。 */
  form_values?: JsonObject;
}
/** Renderer 提交快照；同一传输重试沿用全部字段与 request_id。 */
export interface PresentationActionSubmission {
  /** 宿主生成的一次操作身份，Session 用它幂等接收。 */
  request_id: string;
  /** 实际点击控件当前可见文字；图标控件使用其可访问名称。 */
  label: string;
  /** 显式 @ToAssistant 消息表达的用户请求。 */
  intent: string;
  /** 显式 context 与表单字段，分别保存避免同名覆盖。 */
  payload: PresentationActionPayload;
}
/** 存入 User data Part 的操作事实；来源由宿主绑定并经服务端核对。 */
export interface PresentationActionData extends PresentationActionSubmission {
  /** 此操作业务协议的固定版本。 */
  schema_version: 1;
  /** 已发布界面所属的 canonical 消息身份。 */
  source_message_id: string;
  /** 已发布界面的 canonical Part 身份。 */
  source_part_id: string;
}
/** 消费端验证版本、严格字段和 JSON 预算；共享协议层不增加运行时依赖。 */
export function validate_presentation_action(value: unknown): asserts value is PresentationActionData {
  const data = value as Record<string, unknown> | null;
  const keys = ["schema_version", "request_id", "source_message_id", "source_part_id", "label", "intent", "payload"];
  if (!data || typeof data !== "object" || Array.isArray(data) || data.schema_version !== 1 || Object.keys(data).some(key => !keys.includes(key))) throw new Error("Invalid Presentation action schema");
  for (const key of keys.slice(1, -1)) if (typeof data[key] !== "string" || !(data[key] as string).trim() || (data[key] as string).length > (key === "intent" ? 8192 : 512)) throw new Error(`Invalid Presentation action ${key}`);
  const payload = data.payload as Record<string, unknown> | null;
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || Object.keys(payload).some(key => !["context", "form_values"].includes(key))) throw new Error("Invalid Presentation payload");
  if ("form_values" in payload && (!payload.form_values || typeof payload.form_values !== "object" || Array.isArray(payload.form_values))) throw new Error("Invalid Presentation form_values");
  validate_session_view_content({ type: "view", power_id: "presentation", schema_version: 1, fallback_text: "action", data: value });
  if (new TextEncoder().encode(JSON.stringify(payload)).byteLength > 16 * 1024) throw new Error("Presentation payload exceeds 16 KiB");
}
/** 识别唯一支持的用户操作；损坏或其他业务 data 返回 null。 */
export function read_presentation_action(part: { /** Part 类型。 */ type: string; /** data 业务类型。 */ data_type?: string; /** 原始数据。 */ data?: unknown }): PresentationActionData | null {
  if (part.type !== "data" || part.data_type !== "presentation_action") return null;
  try { validate_presentation_action(part.data); return part.data; } catch { return null; }
}
