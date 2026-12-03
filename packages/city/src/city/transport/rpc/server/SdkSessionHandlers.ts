/**
 * RPC SDK session handlers。
 *
 * 关键点（中文）
 * - 只处理 `sdk.sessions.*` 方法。
 * - 这些方法是 RemoteAgent RPC transport 的稳定 SDK 面。
 */

import { ServerPromptPowerChannel } from "@/city/transport/session/PromptPowerChannel.js";
import type { RpcRequest } from "@/city/transport/types/RpcProtocol.js";
import type {
  RpcSocketSubscription,
  RpcWriteEvent,
  RpcWriteSuccess,
  RpcRequestHandlerOptions,
} from "@/city/transport/rpc/server/ServerTypes.js";
import { resolve_remote_session_set_input } from "@/city/transport/session/RemoteSessionConfig.js";

/**
 * 解析 Session 列表请求的 Workspace 过滤。
 *
 * 说明（中文）
 * - 显式 `params.workspace_id` 优先，用于 Agent 级跨 Workspace 会话发现。
 * - 未显式指定时回落到 RPC 端点绑定的 Workspace，保持既有作用域语义。
 */
function resolve_list_workspace_id(
  params: { workspace_id?: string } | undefined,
  options: RpcRequestHandlerOptions,
): string | undefined {
  return String(params?.workspace_id || "").trim() || options.workspace?.id;
}

/**
 * 处理 SDK session RPC 请求。
 */
export async function handle_sdk_session_rpc_request(params: {
  /** 当前 RPC 请求。 */
  request: RpcRequest;
  /** handler 依赖。 */
  options: RpcRequestHandlerOptions;
  /** 当前 socket 的订阅表。 */
  subscriptions: Map<string, RpcSocketSubscription>;
  /** 成功帧写入函数。 */
  write_success: RpcWriteSuccess;
  /** 事件帧写入函数。 */
  write_event: RpcWriteEvent;
}): Promise<boolean> {
  const { request, options, subscriptions, write_success, write_event } = params;
  const session_context = options.workspace ? { workspace: options.workspace } : undefined;
  const get_session = async (session_id: string, type?: string) =>
    await options.sessions.get(session_id, type, session_context);

  switch (request.method) {
    case "sdk.sessions.archived.get":
    case "sdk.sessions.archived.messages":
    case "sdk.sessions.archived.configuration":
    case "sdk.sessions.archived.interactions":
    case "sdk.sessions.archived.context_usage":
    case "sdk.sessions.archived.remove": {
      const session_id = request.params.session_id;
      if (!/^[0-9a-f-]{36}$/iu.test(session_id)) throw new Error("session_validation_error");
      if (request.method === "sdk.sessions.archived.remove") {
        write_success(request.id, { data: await options.sessions.remove_archived(session_id) });
        return true;
      }
      const view = await options.sessions.read_archived(session_id);
      const data = request.method === "sdk.sessions.archived.messages" ? await view.messages(request.params.input)
        : request.method === "sdk.sessions.archived.configuration" ? await view.configuration()
        : request.method === "sdk.sessions.archived.interactions" ? await view.interactions()
        : request.method === "sdk.sessions.archived.context_usage" ? await view.read_context_usage()
        : { session_id: view.session_id, metadata: view.metadata, archived: true };
      write_success(request.id, { data });
      return true;
    }
    case "sdk.powers.open": {
      const session = await get_session(request.params.session_id, request.params.type);
      const subscription_id = request.params.subscription_id;
      if (subscriptions.has(subscription_id)) throw new Error("Subscription already exists");
      const key = JSON.stringify([options.agent?.id, session.id, session.type]);
      const channel = new ServerPromptPowerChannel(key, (event) => write_event({ type: "power-event", subscription_id, event }));
      subscriptions.set(subscription_id, { session_id: session.id, power_channel: channel, unsubscribe: () => channel.close() });
      channel.abort_controller.signal.addEventListener("abort", () => subscriptions.delete(subscription_id), { once: true });
      write_success(request.id, { channel_id: channel.id });
      return true;
    }
    case "sdk.powers.result": {
      const channel = [...subscriptions.values()].find((item) => item.power_channel?.id === request.params.channel_id)?.power_channel;
      if (!channel) throw new Error("Power channel unavailable on this connection");
      channel.result(request.params.result);
      write_success(request.id, {});
      return true;
    }
    case "sdk.powers.close": {
      const channel = [...subscriptions.values()].find((item) => item.power_channel?.id === request.params.channel_id)?.power_channel;
      channel?.close();
      write_success(request.id, {});
      return true;
    }
    case "sdk.sessions.list": {
      const workspace_id = resolve_list_workspace_id(request.params, options);
      const page = await options.sessions.list({
        ...request.params,
        ...(workspace_id ? { workspace_id } : {}),
      });
      write_success(request.id, { page });
      return true;
    }
    case "sdk.sessions.create": {
      const session = await options.sessions.create({
        ...request.params,
        ...(options.workspace ? { workspace: options.workspace } : {}),
      });
      write_success(request.id, { session: await session.get_info() });
      return true;
    }
    case "sdk.sessions.get": {
      const session = await get_session(request.params.session_id, request.params.type);
      write_success(request.id, { session: await session.get_info() });
      return true;
    }
    case "sdk.sessions.prompt": {
      const session = await get_session(request.params.session_id, request.params.type);
      const { powers, execution_channel_id, ...base } = request.params.input;
      if (!powers?.length && execution_channel_id) throw new Error("Power channel requires Powers");
      const channel = powers?.length
        ? [...subscriptions.values()].find((item) => item.power_channel?.id === execution_channel_id)?.power_channel
        : undefined;
      if (powers?.length && !channel) throw new Error("Power execution channel unavailable on this connection");
      try {
        const runtime_powers = channel?.prepare(request.params.input, JSON.stringify([options.agent?.id, session.id, session.type]));
        const turn = await session.prompt({ ...base, ...(runtime_powers ? { powers: runtime_powers } : {}) });
        if (channel) void turn.finished.then(() => channel.close(), () => channel.close());
        write_success(request.id, { turn: { id: turn.id, result: turn.result } });
      } catch (error) { channel?.close(); throw error; }
      return true;
    }
    case "sdk.sessions.stop": {
      const session = await get_session(request.params.session_id, request.params.type);
      const result = await session.stop(request.params.expected_turn_id, request.params.expected_message);
      write_success(request.id, { result });
      return true;
    }
    case "sdk.sessions.messages": {
      const session = await get_session(request.params.session_id, request.params.type);
      const messages = await session.messages(request.params.input);
      write_success(request.id, { messages });
      return true;
    }
    case "sdk.sessions.interactions": {
      const session = await get_session(request.params.session_id, request.params.type);
      write_success(request.id, { interactions: await session.interactions() });
      return true;
    }
    case "sdk.sessions.status": {
      const session = await get_session(request.params.session_id, request.params.type);
      write_success(request.id, { status: await session.status() });
      return true;
    }
    case "sdk.sessions.set": {
      const session = await get_session(request.params.session_id, request.params.type);
      const input = await resolve_remote_session_set_input({
        config: request.params.input,
      });
      await session.set(input, request.params.options);
      write_success(request.id, { queued: true });
      return true;
    }
    case "sdk.sessions.retry_model_step": {
      const session = await get_session(request.params.session_id, request.params.type);
      write_success(request.id, { result: await session.retry_model_step(request.params.input) });
      return true;
    }
    case "sdk.sessions.respond": {
      const session = await get_session(request.params.session_id, request.params.type);
      write_success(request.id, {
        result: await session.respond(request.params.input),
      });
      return true;
    }
    case "sdk.sessions.system": {
      const session = await get_session(request.params.session_id, request.params.type);
      write_success(request.id, { system: await session.system() });
      return true;
    }
    case "sdk.sessions.fork": {
      const session = await get_session(request.params.session_id, request.params.type);
      const forked = await session.fork({
        message_id: request.params.message_id,
        include_message: request.params.include_message,
        replace: request.params.replace,
      });
      write_success(request.id, { session: await forked.get_info() });
      return true;
    }
    case "sdk.sessions.subscribe": {
      const session = await get_session(request.params.session_id, request.params.type);
      const subscription_id = [
        request.params.session_id,
        Date.now(),
        Math.random().toString(36).slice(2, 10),
      ].join(":");
      const unsubscribe = session.subscribe((event) => {
        write_event({
          type: "event",
          subscription_id: subscription_id,
          event,
        });
      });
      subscriptions.set(subscription_id, {
        session_id: request.params.session_id,
        unsubscribe,
      });
      write_success(request.id, { subscription_id: subscription_id });
      return true;
    }
    case "sdk.sessions.unsubscribe": {
      const subscription = subscriptions.get(request.params.subscription_id);
      if (subscription) {
        if (subscription.interaction_agent_id !== undefined) throw new Error("Use Agent interactions unsubscribe for this subscription");
        subscription.unsubscribe();
        subscriptions.delete(request.params.subscription_id);
      }
      write_success(request.id, { unsubscribed: true });
      return true;
    }
    case "sdk.sessions.archive": {
      const result = await options.sessions.archive({
        id: request.params.session_id, operation_id: request.params.operation_id,
        root_session_id: request.params.root_session_id, type: request.params.type,
      });
      write_success(request.id, { result });
      return true;
    }
    case "sdk.sessions.archived.list": {
      const workspace_id = resolve_list_workspace_id(request.params, options);
      const page = await options.sessions.archived({
        ...request.params,
        ...(workspace_id ? { workspace_id } : {}),
      });
      write_success(request.id, { page });
      return true;
    }
    case "sdk.sessions.archived.clean": {
      const result = await options.sessions.clean_archive();
      write_success(request.id, { removed_session_ids: result.removed_session_ids });
      return true;
    }
    default:
      return false;
  }
}
