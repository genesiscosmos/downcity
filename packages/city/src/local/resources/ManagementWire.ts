/** 管理通道两端共用的帧约定。只负责字段及大小约束，不打开连接或加载宿主。 */
import { change_model, type ModelChange } from '@downcity/type';

/** 本机管理协议版本；不兼容的客户端拒绝执行。 */
export const MANAGEMENT_VERSION = 1;
export const MAX_FRAME_BYTES = 16 * 1024 * 1024;

// 20 MiB 文件可能同时出现在草稿与执行输入，Windows 封装后还会增加约三分之一。
export const MAX_ATTACHMENT_REQUEST_BYTES = 96 * 1024 * 1024;
/** Reassemble one response across multiple frames. */
export function single_record(method: string) { return method.startsWith('source.') || method === 'builtin.invoke' || method === 'builtin.invoke_config' || method === 'session.record' || method === 'group.session.messages'
  || method === 'workspace.read_ssh_file' || method === 'workspace.read_ssh_readme' || method === 'workspace.list_ssh_files'; }

/** 仅用户消息的附件可分帧；控制请求与普通文本仍受单帧限制。 */
export function has_attachment(method: string, input: Record<string, unknown>): boolean {
  if (method !== "group.session.send" && method !== "session.send" && method !== "session.enqueue" && method !== "session.rewrite") return false;
  const message = input.message;
  return !!message && typeof message === "object" && "query" in message && Array.isArray(message.query)
    && message.query.some(part => part?.type === "file" && typeof part.url === "string" && part.url.startsWith("data:"));
}

/** 客户端提交的单次管理请求。 */
export interface ManagementRequest {
  /** 请求标识，用于核对响应。 */
  id: string;
  /** 版本握手在每个请求上执行。 */
  version: number;
  /** 创建请求时已发现的宿主实例。 */
  instance_id: string;
  /** 已解析的数据根身份。 */
  root_identity: string;
  /** handshake 或显式资源用例。 */
  method: string;
  /** 业务参数，不含 transport 身份。 */
  input: Record<string, unknown>;
  /** 短时请求 nonce 的创建时间，用于认证通道防重放。 */
  issued_at: number;
}

/** JSON 不保留 undefined。只有合法的显式继承才编码为 inherit；缺字段、关闭和实际选择分别处理。 */
export function model_change_frame(method: string, input: Record<string, unknown>, direction: 'encode' | 'decode') {
  const session = method === 'session.set_settings';
  if (!session && method !== 'model.change_model') return input;
  const fields = session ? input.settings : input;
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return input;
  const key = session ? 'model_change' : 'change';
  const change = (fields as Record<string, unknown>)[key];
  if (!change || typeof change !== 'object' || !Object.hasOwn(change, 'selection')) return input;
  if (direction === 'encode') change_model({}, change as ModelChange);
  const selection = Reflect.get(change, 'selection');
  if (selection !== (direction === 'encode' ? undefined : 'inherit')) return input;
  const mapped = { ...fields, [key]: { ...change, selection: direction === 'encode' ? 'inherit' : undefined } };
  return session ? { ...input, settings: mapped } : mapped;
}
