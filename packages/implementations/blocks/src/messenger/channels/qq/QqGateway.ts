/**
 * QQ Bot 单分片 WebSocket 网关。只处理登录、心跳、会话恢复与消息派发。
 * 短暂断线时尝试恢复已有会话；恢复失败或会话失效后，由 MessengerAccounts
 * 统一退避并创建新 Connector。连接身份同时隔离迟到的 HTTP 结果、帧和回调。
 */
import { Agent } from "node:https";
import { resolve_outbound_no_proxy_rules, resolve_outbound_proxy_url } from "@downcity/city/http";
import WebSocket from "ws";
import type { MessengerConnectorStatus } from "../../types/MessengerConnector.js";

const GROUP_AND_C2C_EVENT = 1 << 25;
const CONNECT_TIMEOUT_MS = 30_000;

/** 群全量与群 @ 共用一个 Intent，必须保留事件名以区分平台的投递方式。 */
export type QqMessageEvent = "C2C_MESSAGE_CREATE" | "GROUP_AT_MESSAGE_CREATE" | "GROUP_MESSAGE_CREATE";

interface GatewayOptions {
  /** 原始 access_token，协议前缀由网关添加。 */
  token: () => Promise<string>;
  /** 从官方接入点接口取得本次连接的 WSS 地址。 */
  gateway: () => Promise<string>;
  /** 按平台顺序交付原始 d；成功返回后才推进恢复游标。 */
  receive: (event: QqMessageEvent, data: unknown) => Promise<void>;
  /** 平台变更接收范围或机器人离群时，释放该群尚未使用的上下文。 */
  reset_group: (chat_id: string) => void;
}

interface GatewaySession {
  /** READY 分配的会话标识，仅驻留内存。 */
  id: string;
  /** 已成功处理的最后一个 Dispatch 序号，用于断线补发。 */
  seq: number;
}

interface Connection {
  /** 等待令牌和地址时尚未创建的物理连接。 */
  socket?: WebSocket;
  /** 本次 WSS 握手使用的出站传输。 */
  agent?: Agent;
  /** 覆盖取令牌、查询地址、升级及等待 READY / RESUMED 的总时限。 */
  deadline: ReturnType<typeof setTimeout>;
  /** HELLO 指定的心跳任务，存在时才允许处理 Dispatch。 */
  heartbeat?: ReturnType<typeof setInterval>;
  /** 上一周期的心跳是否仍未收到 ACK。 */
  awaiting_ack: boolean;
  /** 最新收到的序号，供心跳使用，独立于异步入站进度。 */
  latest_seq: number | null;
  /** 初次登录在 READY 后获得，恢复连接从上一连接复制。 */
  session?: GatewaySession;
  /** 是否已经收到登录完成或补发完成的确认。 */
  connected: boolean;
  /** 恢复后至少经过一次健康心跳才再次允许快速恢复。 */
  can_resume: boolean;
  /** 串行交付入站事件，不阻塞协议控制帧。 */
  deliveries: Promise<void>;
  /** 通知等待启动的调用方，网关已完成鉴权。 */
  resolve: () => void;
  /** 结束尚未完成的启动，仅传递可公开的错误。 */
  reject: (error: Error) => void;
}

/** Node 的代理按主机精确匹配；补齐 City 域名规则的子域语义。 */
function gateway_agent(): Agent {
  const proxy = resolve_outbound_proxy_url();
  if (!proxy) return new Agent();
  const bypass = resolve_outbound_no_proxy_rules().flatMap((rule) => {
    const host = rule.replace(/^\*?\./u, "");
    return host === "*" || host.includes(":") || host.includes("/") ? [rule] : [host, `.${host}`];
  });
  return new Agent({ proxyEnv: {
    HTTPS_PROXY: proxy.includes("://") ? proxy : `http://${proxy}`,
    NO_PROXY: bypass.join(","),
  } });
}

/** 一个 QQ Bot Account 对应一个网关实例。 */
export class QqGateway {
  private current?: Connection;
  private readiness = Promise.resolve();
  private last_error?: string;

  constructor(private readonly input: GatewayOptions) {}

  /** 同时启动共享一次握手；仅收到 READY / RESUMED 后报告成功。 */
  async start(): Promise<void> {
    if (!this.current) this.connect();
    await this.readiness;
  }

  /** 同步撤销旧连接资格，取令牌或地址尚未完成时也能立即打断启动。 */
  async stop(): Promise<void> {
    if (this.current) this.finish(this.current);
    this.last_error = undefined;
  }

  getExecutorStatus(): MessengerConnectorStatus {
    if (this.last_error) return {
      running: false, linkState: "error", statusText: "连接失败", link_error: this.last_error, detail: {},
    };
    if (!this.current) return { running: false, linkState: "disconnected", statusText: "未连接", detail: {} };
    return this.current.connected
      ? { running: true, linkState: "connected", statusText: "已连接", detail: {} }
      : { running: true, linkState: "connecting", statusText: "连接中", detail: {} };
  }

  private connect(session?: GatewaySession): void {
    this.last_error = undefined;
    this.readiness = new Promise<void>((resolve, reject) => {
      const connection: Connection = {
        session, resolve, reject, connected: false, can_resume: !session,
        latest_seq: session?.seq ?? null, awaiting_ack: false, deliveries: Promise.resolve(),
        deadline: setTimeout(() => this.finish(connection, "QQ 网关连接或鉴权超时"), CONNECT_TIMEOUT_MS),
      };
      this.current = connection;
      void this.open(connection).catch(() => this.finish(connection, "QQ 网关连接失败，请检查凭据和网络设置"));
    });
  }

  private async open(connection: Connection): Promise<void> {
    let token = await this.input.token();
    if (this.current !== connection) return;
    if (!token) return this.finish(connection, "QQ 网关访问令牌不可用");
    const address = await this.input.gateway();
    if (this.current !== connection) return;
    const url = new URL(address);
    if (url.protocol !== "wss:" || url.username || url.password || !url.hostname.endsWith(".qq.com")) return this.finish(connection, "QQ 网关地址无效");
    connection.agent = gateway_agent();
    const socket = new WebSocket(url, {
      agent: connection.agent, handshakeTimeout: CONNECT_TIMEOUT_MS, maxPayload: 4 * 1024 * 1024,
    });
    connection.socket = socket;
    // 不透传 ws、HTTP、代理错误或服务器关闭原因，它们可能带凭据。
    socket.on("error", () => this.interrupt(connection, "QQ 网关网络连接异常"));
    socket.on("close", (code) => {
      const resumable = code < 4000 || code === 4009;
      this.interrupt(connection, `QQ 网关已断开（${code}）`, resumable);
    });
    socket.on("message", (raw) => {
      if (this.current !== connection) return;
      try {
        const { op, d, s, t } = JSON.parse(raw.toString());
        switch (op) {
          case 10: // Hello
            this.identify(connection, token, d?.heartbeat_interval);
            token = "";
            break;
          case 0: // Dispatch
            this.dispatch(connection, t, s, d);
            break;
          case 11: // Heartbeat ACK
            if (connection.awaiting_ack && connection.connected) connection.can_resume = true;
            connection.awaiting_ack = false;
            break;
          case 7: // Reconnect
            this.interrupt(connection, "QQ 网关要求重新连接");
            break;
          case 9: // Invalid Session
            this.interrupt(connection, "QQ 网关会话失效", d === true);
            break;
        }
      } catch {
        this.finish(connection, "QQ 网关数据无效");
      }
    });
  }

  /** HELLO 只处理一次；先校验毫秒间隔，避免异常值被 Node 截为 1ms。 */
  private identify(connection: Connection, access_token: string, interval: number): void {
    if (connection.heartbeat || !Number.isSafeInteger(interval) || interval < 1000 || interval > 2_147_483_647) {
      return this.finish(connection, "QQ 网关心跳配置无效");
    }
    const token = `QQBot ${access_token}`;
    const session = connection.session;
    connection.heartbeat = setInterval(() => {
      if (this.current !== connection) return;
      if (connection.awaiting_ack) return this.interrupt(connection, "QQ 网关心跳超时");
      connection.awaiting_ack = true;
      this.send(connection, 1, connection.latest_seq);
    }, interval);
    if (session) this.send(connection, 6, { token, session_id: session.id, seq: session.seq });
    else this.send(connection, 2, { token, intents: GROUP_AND_C2C_EVENT, shard: [0, 1] });
  }

  private send(connection: Connection, op: number, d: unknown): void {
    const socket = connection.socket;
    if (socket?.readyState !== WebSocket.OPEN) return this.interrupt(connection, "QQ 网关未连接");
    try {
      socket.send(JSON.stringify({ op, d }), (error) => {
        if (error) this.interrupt(connection, "QQ 网关发送失败");
      });
    } catch {
      this.interrupt(connection, "QQ 网关发送失败");
    }
  }

  /** Resume 的补发事件先于 RESUMED 到达；序号必须在前一条交付成功后才提交。 */
  private dispatch(connection: Connection, event: string, seq: number, data: unknown): void {
    if (!connection.heartbeat || !Number.isSafeInteger(seq) || seq < 0 || typeof event !== "string") {
      return this.finish(connection, "QQ 网关事件无效");
    }
    if (event === "READY") {
      const id = data && typeof data === "object" && "session_id" in data && data.session_id;
      if (connection.session || typeof id !== "string" || !id) return this.finish(connection, "QQ 网关会话无效");
      connection.session = { id, seq };
    }
    const session = connection.session;
    if (!session) return this.finish(connection, "QQ 网关未完成鉴权");
    if (event === "READY" || event === "RESUMED") {
      clearTimeout(connection.deadline);
      connection.connected = true;
      connection.resolve();
    }
    if (connection.latest_seq !== null && seq <= connection.latest_seq) return;
    connection.latest_seq = seq;
    connection.deliveries = connection.deliveries.then(async () => {
      if (this.current !== connection) return;
      if (event === "C2C_MESSAGE_CREATE" || event === "GROUP_AT_MESSAGE_CREATE" || event === "GROUP_MESSAGE_CREATE") {
        await this.input.receive(event, data);
      } else if (event === "GROUP_BOT_RECV_SCOPE_CHANGE" || event === "GROUP_DEL_ROBOT") {
        if (data && typeof data === "object" && "group_openid" in data && typeof data.group_openid === "string") {
          this.input.reset_group(`group:${data.group_openid}`);
        }
      }
      session.seq = seq;
    }).catch(() => this.interrupt(connection, "QQ 消息接收失败"));
  }

  /** 仅对已建立的可恢复会话立即尝试一次 Resume，不创建独立的重试调度器。 */
  private interrupt(connection: Connection, reason: string, resumable = true): void {
    if (this.current !== connection) return;
    const session = resumable && connection.connected && connection.can_resume && connection.session;
    this.finish(connection, reason);
    if (session) {
      this.connect({ ...session });
      // 后台恢复没有 start 调用方；失败状态由 MessengerAccounts 健康检查读取。
      void this.readiness.catch(() => undefined);
    }
  }

  private finish(connection: Connection, reason?: string): void {
    if (this.current !== connection) return;
    this.current = undefined;
    this.last_error = reason;
    clearTimeout(connection.deadline);
    clearInterval(connection.heartbeat);
    connection.reject(new Error(reason ?? "QQ 网关已停止"));
    connection.socket?.terminate();
    connection.agent?.destroy();
  }
}
