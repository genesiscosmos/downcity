/**
 * 受本机用户权限保护的管理通道。它只调度显式注册的资源用例，
 * 不暴露远程 HTTP 管理、任意方法执行或文件访问。每次请求都核对实例和 root。
 * 订阅直接转发已有 Session 的 Mutation，不在通道内维护业务状态。
 */

import { session_methods } from '../../city/rpc/SessionMethods.js';
import { session_contract } from '../../city/transport/SessionContract.js';
import type { GroupChange } from './GroupSessionResources.js';
import type { CityChange } from "./types/ResourceChange.js";
import { is_view_call, with_native_view } from './NativeView.js';
import { request_confirmation, page_confirmation, type PageConfirmation } from './PageConfirmation.js';
import type { SessionMutation, SessionMutationSubscriber } from "@downcity/agent";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createServer, type Server, type Socket } from "node:net";
import { mark_city_host_stopping, register_city_host, unregister_city_host, type CityHostState } from "../../city/host/CityHostRegistry.js";
import { as_resource_error, ResourceError } from "./ResourceError.js";
import { create_windows_management_key, encode_management_frame, decode_management_frame } from "./WindowsManagementAuth.js";
import { get_root_identity } from "./RootIdentity.js";
import { runtime_identity } from '../../city/rpc/Protocol.js';
import {
  MANAGEMENT_VERSION, MAX_FRAME_BYTES, MAX_ATTACHMENT_REQUEST_BYTES, single_record,
  has_attachment, model_change_frame, type ManagementRequest,
} from './ManagementWire.js';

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
  /** 只取消可中断的等待，已接收的写入仍由原请求持有。 */
  private waits = new AbortController();
  private preparing_stop = false;
  private mark_stopping?: () => Promise<void>;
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
      channel.mark_stopping = () => mark_city_host_stopping(state.instance_id, root_path);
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
        const pending: Promise<void> = Promise.resolve().then(async () => {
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
            if (channel.closing || (channel.preparing_stop && request.method !== 'handshake')) {
              throw new ResourceError('runtime_closing', 'City is stopping', 5, true);
            }
            const stopping = channel.waits.signal;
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
                ? await dispatcher.dispatch(request.method, model_change_frame(request.method, request.input, 'decode'),
                  search ? AbortSignal.any([search.signal, stopping]) : request.method === 'session.send' ? stopping : undefined,
                  request.method === 'page.call' ? page_confirmation(socket, request.id, stopping, auth_key) : undefined)
                : await Promise.reject(new ResourceError("capability_missing", `Unsupported resource method: ${request.method}`, 5));
            const send = request_confirmation(socket, request.id, stopping, auth_key);
            const data = request.method === 'city.stop' && available_methods.includes(request.method)
              ? await channel.prepare_stop(pending, dispatch) : is_view_call(request.method)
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

  /** 停机请求自身不能参与排空。超时则拒绝本次停机，保留原实例和管理入口。 */
  private async prepare_stop(request: Promise<void>, dispatch: () => Promise<unknown>): Promise<unknown> {
    this.preparing_stop = true;
    this.waits.abort();
    const active = [...this.pending].filter(item => item !== request);
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        Promise.allSettled(active),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new ResourceError('resource_busy', 'City still has active requests', 4, true)), 5_000);
        }),
      ]);
      clearTimeout(timer);
      if (this.closing) throw new ResourceError('runtime_closing', 'City is stopping', 5);
      const reply = await dispatch();
      if (!reply || typeof reply !== 'object' || !('accepted' in reply) || reply.accepted !== true) {
        throw new ResourceError('resource_busy', 'City declined shutdown', 4);
      }
      return reply;
    } catch (error) {
      if (!this.closing) {
        this.waits = new AbortController();
        this.preparing_stop = false;
      }
      throw error;
    } finally { clearTimeout(timer); }
  }

  /**
   * 同步关闭接收门禁，等待已接受 dispatch 后关闭连接与本机凭据。
   * 宿主应从请求处理函数外调用，且在本方法结算后再释放业务数据库。
   */
  close(): Promise<void> {
    if (this.close_promise) return this.close_promise;
    this.closing = true;
    this.waits.abort();
    this.close_promise = this.finish_close();
    return this.close_promise;
  }

  /** 停止监听与业务结算分开等待，空闲客户端不能阻塞退出。 */
  private async finish_close(): Promise<void> {
    // 登记写入失败也必须完成监听回收，不能提前释放仍有请求在使用的数据库。
    try { await this.mark_stopping?.(); }
    catch { console.error('Could not publish City shutdown state'); }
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
