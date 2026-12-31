/**
 * 受本机用户权限保护的管理通道。它只调度显式注册的资源用例，
 * 不暴露远程 HTTP 管理、任意方法执行或文件访问。每次请求都核对实例和 root。
 * 订阅直接转发已有 Session 的 Mutation，不在通道内维护业务状态。
 */

import { session_methods } from '../../city/rpc/SessionMethods.js';
import { change_model, type ModelChange } from '@downcity/type';
import { session_contract } from '../../city/transport/SessionContract.js';
import type { GroupChange } from './GroupSessionResources.js';
import type { CityChange } from "./types/ResourceChange.js";
import { handle_view, is_view_call, with_native_view, type NativeView, type ViewRequest } from './NativeView.js';
import { request_confirmation, page_confirmation, type PageConfirmation } from './PageConfirmation.js';
import type { LocalWatch } from "../types/LocalHostClient.js";
import type { SessionMutation, SessionMutationSubscriber } from "@downcity/agent";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createConnection, createServer, type Server, type Socket } from "node:net";
import { randomUUID } from "node:crypto";
import { register_city_host, unregister_city_host, type CityHostState } from "../../city/host/CityHostRegistry.js";
import { as_resource_error, ResourceError } from "./ResourceError.js";
import { create_windows_management_key, read_windows_management_key, encode_management_frame, decode_management_frame } from "./WindowsManagementAuth.js";
import { get_root_identity } from "./RootIdentity.js";

/** 本机管理协议版本；不兼容的客户端拒绝执行。 */
export const MANAGEMENT_VERSION = 1;
import { runtime_identity } from '../../city/rpc/Protocol.js';
const MAX_FRAME_BYTES = 16 * 1024 * 1024;

// 20 MiB 文件可能同时出现在草稿与执行输入，Windows 封装后还会增加约三分之一。
const MAX_ATTACHMENT_REQUEST_BYTES = 96 * 1024 * 1024;
/** Reassemble one response across multiple frames. */
function single_record(method: string) { return method.startsWith('source.') || method === 'builtin.invoke' || method === 'builtin.invoke_config' || method === 'session.record' || method === 'group.session.messages'
  || method === 'workspace.read_ssh_file' || method === 'workspace.read_ssh_readme' || method === 'workspace.list_ssh_files'; }

const SEGMENT_CHARS = 4 * 1024 * 1024;

/** 仅用户消息的附件可分帧；控制请求与普通文本仍受单帧限制。 */
function has_attachment(method: string, input: Record<string, unknown>): boolean {
  if (method !== "group.session.send" && method !== "session.send" && method !== "session.enqueue" && method !== "session.rewrite") return false;
  const message = input.message;
  return !!message && typeof message === "object" && "query" in message && Array.isArray(message.query)
    && message.query.some(part => part?.type === "file" && typeof part.url === "string" && part.url.startsWith("data:"));
}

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

/** 白名单用例调度，由宿主注入工厂和具体资源实现。 */
export interface ResourceDispatcher {
  /** 当前宿主实际装配的方法，不代表调用者已经获得授权。 */
  available_methods?: readonly string[];
  /** 兼容旧握手字段；新代码应读取 available_methods。 */
  readonly capabilities?: readonly string[];
  /** 当前调用者被授予的能力；未绑定调用者时为空。 */
  readonly grants?: readonly string[];
  /** 执行已验证身份的用例；input 由各用例继续校验。 */
  dispatch: (method: string, input: Record<string, unknown>, signal?: AbortSignal, confirm?: PageConfirmation) => Promise<unknown>;
  /** 只转发指定 Session 的未来事件，连接释放时取消。 */
  watch?: (input: Record<string, unknown>, subscriber: SessionMutationSubscriber) => Promise<() => void>;
  /** 同一管理通道上的目录流，独立于单会话事件。 */
  watch_group?: (input: Record<string, unknown>, receive: (change: GroupChange) => void) => () => void;
  /** Subscribe to directory changes. */
  watch_changes?: (subscriber: (change: CityChange) => void, input: Record<string, unknown>, signal: AbortSignal) => (() => void) | Promise<() => void>;
  /** 宿主关闭时取消本 dispatcher 自有的响应句柄；不得关闭借用的 City 或数据库。 */
  dispose?: () => Promise<void>;
}

/** 客户端提交的单次管理请求。 */
interface ManagementRequest {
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

/** 独立管理监听的生命周期；不拥有 City 或业务数据库。 */
export class ManagementChannel {
  /** 向 host 描述发布的 socket / named pipe 地址。 */
  readonly endpoint: string;
  /** 已连接客户端；关闭时保留已接受请求的连接直到响应结算。 */
  private readonly sockets = new Set<Socket>();
  /** 正在处理请求的连接，不把客户端断开误认为业务操作完成。 */
  private readonly active_sockets = new Set<Socket>();
  /** 已接受请求的结算边界，包含 dispatch 与响应编码。 */
  private readonly pending = new Set<Promise<void>>();
  /** 关闭开始后不再接受新的请求帧。 */
  private readonly confirmations = new AbortController();
  private closing = false;
  /** 并发与重复 close 共享同一次关闭结果。 */
  private close_promise?: Promise<void>;

  private constructor(private readonly server: Server, endpoint: string, private readonly credential_path?: string) { this.endpoint = endpoint; }

  /** 监听与登记成对取得；登记失败只回收本次监听，绝不撤销竞争者的记录。 */
  static async publish(
    root_path: string,
    binding: Pick<CityHostState, "owner" | "instance_id" | "rpc_host" | "rpc_port" | "http_host" | "http_port">,
    dispatcher: ResourceDispatcher,
  ): Promise<ManagementChannel> {
    const available_methods = dispatcher.available_methods ?? dispatcher.capabilities ?? [];
    const state: CityHostState = {
      ...binding, pid: process.pid, started_at: new Date().toISOString(), state: "ready",
      management_version: MANAGEMENT_VERSION, root_identity: get_root_identity(root_path),
      available_methods: [...available_methods],
      capabilities: [...available_methods],
    };
    const channel = await ManagementChannel.listen(root_path, state, dispatcher);
    try {
      await register_city_host({ ...state, management_endpoint: channel.endpoint }, root_path);
      channel.unregister = () => unregister_city_host(state.instance_id, root_path);
      return channel;
    } catch (error) {
      try { await channel.close(); }
      catch (failure) { throw new AggregateError([error, failure], "City host publication rollback failed"); }
      throw error;
    }
  }

  /** 先关闭入口、排空业务，再于释放根租约之前撤销登记。 */
  private unregister?: () => Promise<void>;
  async unpublish(): Promise<void> {
    await this.close();
    await this.unregister?.();
    this.unregister = undefined;
  }

  /** 只在宿主持有 root 独占租约后调用。 */
  static async listen(root_path: string, state: CityHostState, dispatcher: ResourceDispatcher): Promise<ManagementChannel> {
    const identity = get_root_identity(root_path);
    const user_id = process.getuid?.() ?? os.userInfo().username;
    const directory = path.join(os.tmpdir(), `downcity-management-${user_id}`);
    let endpoint: string;
    const auth_key = process.platform === "win32" ? await create_windows_management_key(root_path, state.instance_id) : undefined;
    const seen_requests = new Map<string, number>();
    if (process.platform === "win32") {
      endpoint = `\\\\.\\pipe\\downcity-${identity.slice(0, 24)}-${state.instance_id}`;
    } else {
      await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      const stat = await fs.lstat(directory);
      if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid?.()) {
        throw new ResourceError("permission_denied", "Management socket directory is not owned by this user", 6);
      }
      await fs.chmod(directory, 0o700);
      endpoint = path.join(directory, `${identity.slice(0, 16)}-${state.instance_id.slice(0, 8)}.sock`);
    }
    const server = createServer();
    const channel = new ManagementChannel(server, endpoint, auth_key ? path.join(root_path, "runtimes", "city", "management-auth", `${state.instance_id}.key`) : undefined);
    server.on("connection", (socket) => {
      if (channel.closing) { socket.destroy(); return; }
      channel.sockets.add(socket);
      socket.once("close", () => channel.sockets.delete(socket));
      socket.on("error", () => socket.destroy());
      let buffer = "";
      let frame_bytes = 0;
      let total_bytes = 0;
      const segments: string[] = [];
      let received = false;
      socket.setTimeout(30_000, () => { if (!received) socket.destroy(); });
      socket.setEncoding("utf8");
      socket.on("data", (chunk) => {
        if (received) return;
        if (channel.closing) { socket.destroy(); return; }
        // 一个 TCP/pipe 读取可包含相邻帧；按新增字节计数，避免对大附件反复遍历。
        let offset = 0;
        let body: string | undefined;
        while (offset < chunk.length) {
          const newline = chunk.indexOf("\n", offset);
          const piece = chunk.slice(offset, newline < 0 ? chunk.length : newline);
          frame_bytes += Buffer.byteLength(piece);
          if (frame_bytes + 1 > MAX_FRAME_BYTES) { socket.destroy(); return; }
          buffer += piece;
          if (newline < 0) return;
          offset = newline + 1;
          if (!segments.length && !buffer.startsWith("+")) { body = buffer; break; }
          const marker = buffer[0];
          total_bytes += frame_bytes - 1;
          if ((marker !== "+" && marker !== ".") || frame_bytes <= 1 || segments.length >= 25
            || total_bytes > MAX_ATTACHMENT_REQUEST_BYTES) { socket.destroy(); return; }
          segments.push(buffer.slice(1));
          buffer = "";
          frame_bytes = 0;
          if (marker === ".") { body = segments.join(""); break; }
        }
        if (body === undefined) return;
        const multipart = segments.length > 0;
        segments.length = 0;
        buffer = "";
        received = true;
        socket.setTimeout(0);
        channel.active_sockets.add(socket);
        const pending = Promise.resolve().then(async () => {
          let id: unknown = null;
          try {
            const request = decode_management_frame(body, auth_key) as ManagementRequest;
            id = request.id;
            if (auth_key) {
              const now = Date.now();
              for (const [key, time] of seen_requests) if (now - time > 60_000) seen_requests.delete(key);
              if (typeof request.id !== "string" || !Number.isFinite(request.issued_at) || Math.abs(now - request.issued_at) > 30_000 || seen_requests.has(request.id) || seen_requests.size >= 10_000) throw new ResourceError("unauthorized", "Expired or replayed management request", 6);
              seen_requests.set(request.id, now);
            }
            if (request.version !== MANAGEMENT_VERSION) throw new ResourceError("capability_missing", "Management protocol version is incompatible", 5);
            if (request.instance_id !== state.instance_id || request.root_identity !== identity) {
              throw new ResourceError("host_identity_mismatch", "City instance or root changed; discover the host again", 5);
            }
            if (multipart && !has_attachment(request.method, request.input)) throw new ResourceError("invalid_input", "Expected a message attachment", 2);
            const available_methods = dispatcher.available_methods ?? dispatcher.capabilities ?? [];
            if (available_methods.includes(request.method) && (
              (request.method === "group.session.watch" && dispatcher.watch_group) || (request.method === session_contract.events.ipc && dispatcher.watch) || (request.method === "city.watch" && dispatcher.watch_changes)
            )) {
              let sequence = 0;
              const send = (data?: SessionMutation | CityChange | GroupChange) => {
                if (socket.destroyed) return;
                const frame = encode_management_frame({ id, success: true, sequence: sequence++, data }, auth_key);
                // 慢读者必须重新同步，不能无限积压或静默丢事件。
                if (socket.writableLength + Buffer.byteLength(frame) > MAX_FRAME_BYTES) socket.destroy();
                else socket.write(`${frame}\n`);
              };
              // 注册和 Promise 返回之间也可能收到事件，第一帧始终是就绪确认。
              const publish = (event: CityChange | SessionMutation | GroupChange) => {
                if (!sequence) send();
                send(event);
              };
              const lifetime = new AbortController();
              socket.once('close', () => lifetime.abort());
              if (socket.destroyed) return;
              const unsubscribe = request.method === "group.session.watch" ? dispatcher.watch_group!(request.input, publish)
                : request.method === "city.watch"
                ? await dispatcher.watch_changes!(publish, request.input, lifetime.signal) : await dispatcher.watch!(request.input, publish);
              if (socket.destroyed) unsubscribe();
              else {
                socket.once("close", unsubscribe);
                if (!sequence) send();
              }
              return;
            }
            // 只读搜索跟随客户端取消；已接受的写入和执行独立完成。
            const search = request.method === 'workspace.find_ssh_files' ? new AbortController() : undefined;
            if (search) {
              if (socket.destroyed) search.abort();
              else socket.once('close', () => search.abort());
            }
            const dispatch = async () => request.method === "handshake"
              ? { ...state, session_methods: available_methods.includes('sdk.rpc') ? session_methods : [], runtime: runtime_identity, management_version: MANAGEMENT_VERSION, root_identity: identity, available_methods, capabilities: available_methods, grants: dispatcher.grants ?? [] }
              : available_methods.includes(request.method)
                ? await dispatcher.dispatch(request.method, model_change_frame(request.method, request.input, 'decode'), search?.signal,
                  request.method === 'page.call' ? page_confirmation(socket, request.id, channel.confirmations.signal, auth_key) : undefined)
                : await Promise.reject(new ResourceError("capability_missing", `Unsupported resource method: ${request.method}`, 5));
            const send = request_confirmation(socket, request.id, channel.confirmations.signal, auth_key);
            const data = is_view_call(request.method)
              ? await with_native_view(view => send({ view }), dispatch) : await dispatch();
            // 草稿和历史页可能超过单帧。逐条分段并等待写出，每帧沿用本机认证与请求身份。
            if (single_record(request.method) || request.method === 'session.pending') {
              let sequence = 0;
              for (const entry of single_record(request.method) ? [data] : data as unknown[]) {
                const text = JSON.stringify(entry);
                const step = 1024 * 1024;
                for (let offset = 0; offset < text.length; offset += step) {
                  if (socket.destroyed) return;
                  const frame = encode_management_frame({ id, success: true, sequence: sequence++,
                    data: text.slice(offset, offset + step), last: offset + step >= text.length }, auth_key);
                  await new Promise<void>((resolve, reject) => socket.write(`${frame}\n`, error => error ? reject(error) : resolve()));
                }
              }
              socket.end(`${encode_management_frame({ id, success: true, sequence, data: null }, auth_key)}\n`);
              return;
            }
            socket.end(`${encode_management_frame({ id, success: true, data }, auth_key)}\n`);
          } catch (error) {
            const failure = as_resource_error(error);
            socket.end(`${encode_management_frame({ id, success: false, error: { code: failure.code, message: failure.message, exit_code: failure.exit_code, retryable: failure.retryable, details: failure.details } }, auth_key)}\n`);
          }
        });
        channel.pending.add(pending);
        // 响应编码或连接异常也必须结算，避免未处理的 rejection 脱离关闭所有权。
        void pending.then(() => {
          channel.pending.delete(pending);
          channel.active_sockets.delete(socket);
        }, () => {
          channel.pending.delete(pending);
          channel.active_sockets.delete(socket);
          socket.destroy();
        });
      });
    });
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(endpoint, () => { server.off("error", reject); resolve(); });
      });
      if (process.platform !== "win32") await fs.chmod(endpoint, 0o600);
      return channel;
    } catch (error) {
      // 监听成功后权限收敛仍可能失败，不能把已取得的句柄留给下一次启动。
      if (server.listening) {
        try { await channel.close(); }
        catch (cleanup_error) { throw new AggregateError([error, cleanup_error], "Management startup rollback failed"); }
      } else if (channel.credential_path) await fs.rm(channel.credential_path, { force: true });
      throw error;
    }
  }

  /**
   * 同步关闭接收门禁，等待已接受 dispatch 后关闭连接与本机凭据。
   * 宿主应从请求处理函数外调用，且在本方法结算后再释放业务数据库。
   */
  close(): Promise<void> {
    if (this.close_promise) return this.close_promise;
    this.closing = true;
    this.confirmations.abort();
    this.close_promise = this.finish_close();
    return this.close_promise;
  }

  /** 停止监听与业务结算分开等待，空闲客户端不能阻塞退出。 */
  private async finish_close(): Promise<void> {
    const listener_closed = new Promise<Error | undefined>((resolve) => {
      this.server.close((error) => resolve(error));
    });
    for (const socket of this.sockets) {
      if (!this.active_sockets.has(socket)) socket.destroy();
    }
    await Promise.allSettled([...this.pending]);
    for (const socket of this.sockets) socket.destroy();
    const listener_error = await listener_closed;
    if (process.platform !== "win32") await fs.rm(this.endpoint, { force: true });
    if (this.credential_path) await fs.rm(this.credential_path, { force: true });
    if (listener_error) throw listener_error;
  }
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

/** JSON 不保留 undefined。只有合法的显式继承才编码为 inherit；缺字段、关闭和实际选择分别处理。 */
function model_change_frame(method: string, input: Record<string, unknown>, direction: 'encode' | 'decode') {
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
