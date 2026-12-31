/** 本机管理请求和订阅。只连接已发现且已验证的实例，不包含监听器和宿主生命周期。 */
import type { GroupChange } from './GroupSessionResources.js';
import type { CityChange } from "./types/ResourceChange.js";
import { handle_view, is_view_call, type NativeView, type ViewRequest } from './NativeView.js';
import { type PageConfirmation } from './PageConfirmation.js';
import type { LocalWatch } from "../types/LocalHostClient.js";
import type { SessionMutation } from "@downcity/agent";
import { createConnection, type Socket } from "node:net";
import { randomUUID } from "node:crypto";
import { type CityHostState } from "../../city/host/CityHostRegistry.js";
import { ResourceError } from "./ResourceError.js";
import { read_windows_management_key, encode_management_frame, decode_management_frame } from "./WindowsManagementAuth.js";
import { get_root_identity } from "./RootIdentity.js";
import {
  MANAGEMENT_VERSION, MAX_FRAME_BYTES, MAX_ATTACHMENT_REQUEST_BYTES, single_record,
  has_attachment, model_change_frame, type ManagementRequest,
} from './ManagementWire.js';

const SEGMENT_CHARS = 4 * 1024 * 1024;

/** 切分已经完整编码的请求。接收端只在末帧后对原始整体执行解码、身份检查与调度。 */
function write_request(socket: Socket, request: ManagementRequest, key?: Buffer): void {
  const body = encode_management_frame(request, key);
  const size = Buffer.byteLength(body);
  if (size + 1 <= MAX_FRAME_BYTES) { socket.write(`${body}\n`); return; }
  if (size > MAX_ATTACHMENT_REQUEST_BYTES || !has_attachment(request.method, request.input)) {
    throw new ResourceError("frame_too_large", "Management request exceeds frame limit", 2);
  }
  let offset = 0;
  const write_next = () => {
    while (!socket.destroyed && offset < body.length) {
      let end = Math.min(offset + SEGMENT_CHARS, body.length);
      // 按 UTF-16 切片时不能把一个字符的代理对分到两次 UTF-8 编码中。
      const last = body.charCodeAt(end - 1);
      if (last >= 0xd800 && last <= 0xdbff) end--;
      const frame = (end === body.length ? "." : "+") + body.slice(offset, end) + "\n";
      offset = end;
      if (!socket.write(frame)) {
        if (offset < body.length) socket.once("drain", write_next);
        return;
      }
    }
  };
  write_next();
}

/** 请求已发现的本机宿主；超时只断连接，不取消已提交的操作。 */
export async function request_management(
  state: CityHostState,
  root_path: string,
  method: string,
  input: Record<string, unknown> = {},
  timeout_ms = 30_000,
  abort_signal?: AbortSignal,
  watch?: LocalWatch,
  confirm?: PageConfirmation,
  view?: NativeView,
): Promise<unknown> {
  if (!state.management_endpoint || state.management_version !== MANAGEMENT_VERSION || state.state !== "ready") {
    throw new ResourceError("capability_missing", "Current City host does not expose a ready management channel", 5);
  }
  const root_identity = get_root_identity(root_path);
  if (state.root_identity !== root_identity) throw new ResourceError("host_identity_mismatch", "Discovered host belongs to another root", 5);
  const auth_key = process.platform === "win32" ? await read_windows_management_key(root_path, state.instance_id) : undefined;
  return await new Promise((resolve, reject) => {
    const socket = createConnection(state.management_endpoint!);
    const id = randomUUID();
    let buffer = "";
    let settled = false;
    let ready = false;
    let sequence = 0;
    const finish = (error?: unknown, data?: unknown): void => {
      if (settled) return;
      settled = true;
      abort_signal?.removeEventListener("abort", abort);
      socket.destroy();
      if (ready) {
        if (error && !abort_signal?.aborted) {
          try { watch?.on_close(error instanceof Error ? error : new Error(String(error))); }
          catch { /* 消费者回调异常不能中断连接清理。 */ }
        }
      } else if (error) reject(error); else resolve(data);
    };
    const abort = (): void => finish(new ResourceError("cancelled", "Client interrupted; accepted host work continues", 130, false, { outcome: "unknown" }));
    abort_signal?.addEventListener("abort", abort, { once: true });
    if (abort_signal?.aborted) { abort(); return; }
    socket.setTimeout(timeout_ms, () => finish(new ResourceError("operation_timeout", "Management request timed out; an accepted operation may continue", 7, false, { outcome: "unknown" })));
    socket.once("connect", () => {
      try {
        write_request(socket, { id, issued_at: Date.now(), version: MANAGEMENT_VERSION, instance_id: state.instance_id,
          root_identity, method, input: model_change_frame(method, input, 'encode') }, auth_key);
      } catch (error) { finish(error instanceof ResourceError ? error : new ResourceError("invalid_input", "Cannot encode management request", 2)); }
    });
    socket.setEncoding("utf8");
    // 同一批数据可能含多条变更。等待异步订阅者后再交付下一条，暂停读流限制积压。
    socket.on("data", chunk => {
      socket.pause();
      buffer += chunk;
      void drain().then(() => { if (!settled) socket.resume(); }, finish);
    });
    const drain = async () => {
      while (!settled) {
        const newline = buffer.indexOf("\n");
        const line = newline < 0 ? buffer : buffer.slice(0, newline);
        if (Buffer.byteLength(line) > MAX_FRAME_BYTES) throw new ResourceError("internal_error", "Management response exceeds frame limit", 1);
        if (newline < 0) return;
        buffer = buffer.slice(newline + 1);
        await receive(line);
      }
    };
    const records: unknown[] = [];
    let asked = false;
    let segment = "";
    const receive = async (line: string) => {
      try {
        const frame = decode_management_frame(line, auth_key) as {
          /** Host-generated prompt for this request only. */
          confirmation?: { /** 本机窗口请求。 */ view: ViewRequest; /** 本次操作标识。 */ challenge: string } | {
            /** One-time correlation ID. */ challenge: string;
            /** Operation requiring consent. */ operation: Parameters<PageConfirmation>[0];
            /** Actual change calculated by the host. */ details: Parameters<PageConfirmation>[1];
          };
          /** 当前订阅中的连续帧编号。 */
          sequence?: number;
          /** 当前分段是否结束一条草稿。 */
          last?: boolean;
          /** 呼应随机请求 ID，拒绝伪造或交叉响应。 */
          id: string;
          /** 本次业务语义是否成功。 */
          success: boolean;
          /** 成功业务对象。 */
          data?: unknown;
          /** 已认证的失败对象，保持错误协议。 */
          error?: { /** 机器错误码。 */ code?: string; /** 可展示文案。 */ message?: string; /** 退出码。 */ exit_code?: number; /** 可否原输入重试。 */ retryable?: boolean; /** 已提交事实。 */ details?: Record<string, unknown> };
        };
        if (frame.id !== id) throw new ResourceError("host_identity_mismatch", "Management response identity mismatch", 5);
        if (frame.success !== true) {
          const error = frame.error;
          throw new ResourceError(error?.code ?? "internal_error", error?.message ?? "Management operation failed", error?.exit_code ?? 1, error?.retryable === true, error?.details ?? {});
        }
        if (frame.confirmation) {
          const { challenge } = frame.confirmation;
          if (settled || asked || typeof challenge !== 'string') throw new Error('Invalid confirmation');
          asked = true;
          let accepted = false;
          if ('view' in frame.confirmation) {
            if (!is_view_call(method)) throw new Error('Invalid view request');
            accepted = await handle_view(view, frame.confirmation.view);
          } else {
            const { operation, details } = frame.confirmation;
            if (method !== 'page.call' || !['grant', 'revoke', 'write'].includes(operation)) throw new Error('Invalid page confirmation');
            accepted = await confirm?.(operation, details) === true;
          }
          if (!settled && socket.writable) socket.write(`${encode_management_frame({ id, challenge, accepted }, auth_key)}\n`);
          return;
        }
        if (single_record(method) || method === 'session.pending') {
          if (frame.sequence !== sequence++) throw new Error('Session snapshot sequence mismatch');
          if (frame.data === null && !segment) {
            if (single_record(method) && records.length !== 1) throw new Error('Incomplete Session record');
            return finish(undefined, single_record(method) ? records[0] : records);
          }
          if (typeof frame.data !== 'string' || segment.length + frame.data.length > MAX_ATTACHMENT_REQUEST_BYTES) {
            throw new Error('Invalid Session snapshot segment');
          }
          segment += frame.data;
          if (frame.last) { records.push(JSON.parse(segment)); segment = ""; }
          return;
        }
        if (!watch) return finish(undefined, frame.data);
        if (frame.sequence !== sequence++) throw new Error("Session stream sequence mismatch");
        if (!ready) {
          if (frame.data !== undefined) throw new Error("Expected session stream handshake");
          ready = true;
          socket.setTimeout(0);
          resolve(undefined);
        } else {
          if ("group" in watch) await watch.group(frame.data as GroupChange);
          else if ("changes" in watch) await watch.changes(frame.data as CityChange);
          else await watch.subscriber(frame.data as SessionMutation);
        }
      } catch (error) { finish(error); }
    };
    socket.once("error", () => finish(new ResourceError("host_unreachable", "Current City management channel is unreachable", 5, true, { outcome: "unknown" })));
    socket.once("close", () => finish(new ResourceError("host_unreachable", ready ? "Session stream disconnected" : "Management connection closed before a response", 5, true, { outcome: "unknown" })));
  });
}
