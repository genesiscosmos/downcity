/**
 * RemoteAgent RPC transport。
 *
 * 关键点（中文）
 * - 只把 RemoteAgent 的 session actor 方法映射到 RpcClient。
 * - 长连接生命周期由 RpcClient 管理。
 */

import type { AgentInteraction, AgentListInteractionsInput, AgentRespondInteractionInput } from "@downcity/agent";
import type { RemoteInteractionSubscriptionInput } from "@/types/remote/RemoteAgentInteractions.js";
import type {
  AgentCreateSessionInput,
  AgentListSessionsInput,
  AgentArchiveSessionInput,
  AgentArchiveSessionsInput,
  AgentArchiveSessionResult,
  AgentArchiveSessionsResult,
  AgentCleanArchiveResult,
  AgentSessionForkInput,
  AgentSessionInfo,
  AgentSessionStatus,
  AgentSessionSummaryPage,
  AgentSessionSystemSnapshot,
} from "@downcity/agent";
import type {
  ListSessionMessagesInput,
  SessionMessagePage,
} from "@downcity/agent";
import type {
  RemoteAgentBlockActionInput,
  RemoteAgentBlockActionResult,
} from "@/types/remote/RemoteAgentBlockAction.js";
import type { SessionMutation } from "@downcity/agent";
import type { RemotePromptInput, OpenPromptBlockChannel, PromptBlockChannel } from "@/types/remote/PromptBlockTransport.js";
import type { AgentSessionStopResult } from "@downcity/agent";
import { RpcClient, parse_rpc_url } from "@/remote/transports/RpcClient.js";
import type {
  RemoteAgentTransport,
  TransportSubscription,
} from "@/remote/RemoteTransport.js";
import type {
  RespondSessionInteractionInput,
  SessionInteractionResult,
  SessionInteractionRequest,
} from "@downcity/agent";

/**
 * 本机 RPC transport。
 */
export class RpcRemoteAgentTransport implements RemoteAgentTransport {
  private readonly client: RpcClient;

  constructor(url: string) {
    this.client = new RpcClient(parse_rpc_url(url));
  }

  async create_session(input?: AgentCreateSessionInput): Promise<AgentSessionInfo> {
    return await this.client.create_session(input);
  }

  async get_info(session_id: string, type?: string): Promise<AgentSessionInfo> {
    return await this.client.get_session(session_id, type);
  }

  async prompt(
    session_id: string,
    type: string,
    input: RemotePromptInput,
  ): Promise<import("@/types/remote/RemoteTurn.js").RemotePromptTurn> {
    return await this.client.prompt_session({
      session_id,
      type,
      input,
    });
  }

  async open_block_channel(input: OpenPromptBlockChannel): Promise<PromptBlockChannel> {
    return await this.client.open_block_channel(input);
  }

  async stop(session_id: string, type: string, expected_turn_id?: string, expected_message?: import("@downcity/type").SessionMessageCheckpoint): Promise<AgentSessionStopResult> {
    return await this.client.stop_session(session_id, type, expected_turn_id, expected_message);
  }

  async subscribe(params: {
    session_id: string;
    type: string;
    on_ready: () => void;
    on_event: (event: SessionMutation) => void;
    on_close: (error?: unknown) => void;
  }): Promise<TransportSubscription> {
    const subscription = await this.client.subscribe_session({
      session_id: params.session_id,
      type: params.type,
      on_ready: params.on_ready,
      on_event: params.on_event,
      on_close: params.on_close,
    });
    return {
      close: async () => {
        await subscription.unsubscribe();
      },
    };
  }

  async messages(
    session_id: string,
    type: string,
    input?: ListSessionMessagesInput,
  ): Promise<SessionMessagePage> {
    return await this.client.get_session_messages({
      session_id,
      type,
      input,
    });
  }

  async system(session_id: string, type: string): Promise<AgentSessionSystemSnapshot> {
    return await this.client.get_session_system(session_id, type);
  }

  async fork(
    session_id: string,
    type: string,
    input?: AgentSessionForkInput | string,
  ): Promise<AgentSessionInfo> {
    const message_id =
      typeof input === "string"
        ? String(input || "").trim() || undefined
        : String(input?.message_id || "").trim() || undefined;
    return await this.client.fork_session({
      session_id,
      type,
      ...(message_id ? { message_id } : {}),
      ...(typeof input !== "string" && input?.include_message === false ? { include_message: false } : {}),
      ...(typeof input !== "string" && input?.replace === true ? { replace: true } : {}),
    });
  }

  async list_sessions(input?: AgentListSessionsInput): Promise<AgentSessionSummaryPage> {
    return await this.client.list_sessions(input);
  }

  async archive_session(
    input: AgentArchiveSessionInput,
  ): Promise<AgentArchiveSessionResult> {
    return await this.client.archive_session(input);
  }

  async archive_sessions(
    input?: AgentArchiveSessionsInput,
  ): Promise<AgentArchiveSessionsResult> {
    return await this.client.archive_sessions(input);
  }

  async archived_snapshot(session_id: string): Promise<import("@downcity/agent").SessionArchivedSnapshot> {
    return await this.client.archived_request("get", session_id);
  }
  /** 只读归档中的单个 Part，沿用绑定的 Agent。 */
  async archived_part(session_id: string, part_id: string, message_id?: string): Promise<import("@downcity/type").SessionMessage["parts"][number]> {
    return await this.client.archived_request("part", session_id, undefined, part_id, message_id);
  }
  async archived_messages(session_id: string, input?: import("@downcity/agent").SessionReadMessagesInput): Promise<SessionMessagePage> {
    return await this.client.archived_request("messages", session_id, input);
  }
  async archived_configuration(session_id: string): Promise<import("@downcity/agent").SessionReadConfiguration> {
    return await this.client.archived_request("configuration", session_id);
  }
  /** 从 RPC 读取归档记录的持久实际计量，不获取可执行 Session。 */
  async archived_context_usage(session_id: string): Promise<import("@downcity/type").SessionContextUsageState> {
    return await this.client.archived_request("context_usage", session_id);
  }
  async archived_interactions(session_id: string): Promise<SessionInteractionRequest[]> {
    return await this.client.archived_request("interactions", session_id);
  }
  async remove_archived(session_id: string): Promise<boolean> {
    return await this.client.archived_request("remove", session_id);
  }

  async clean_archive(): Promise<AgentCleanArchiveResult> {
    return await this.client.clean_archive();
  }

  async run_block_action(
    input: RemoteAgentBlockActionInput,
  ): Promise<RemoteAgentBlockActionResult> {
    return await this.client.run_internal_block_action({
      block_name: input.block,
      action_name: input.action,
      ...(input.payload !== undefined ? { payload: input.payload } : {}),
    });
  }

  /** 当前 RPC 连接绑定 Agent 的待处理交互列表。 */
  async list_interactions(input?: AgentListInteractionsInput): Promise<AgentInteraction[]> {
    return await this.client.list_interactions(input);
  }

  /** 独立于 Session mutation 的主体交互事件。 */
  async subscribe_interactions(input: RemoteInteractionSubscriptionInput): Promise<TransportSubscription> {
    return await this.client.subscribe_interactions(input);
  }

  /** 普通响应回到原 Session。 */
  async respond_interaction(input: AgentRespondInteractionInput): Promise<SessionInteractionResult> {
    return await this.client.respond_interaction(input);
  }

  /** 受信原 Session 的私密输入专用协议。 */
  async submit_private_interaction(input: AgentRespondInteractionInput): Promise<SessionInteractionResult> {
    return await this.client.submit_private_interaction(input);
  }

  async interactions(session_id: string, type: string): Promise<SessionInteractionRequest[]> {
    return await this.client.get_session_interactions(session_id, type);
  }

  async status(session_id: string, type: string): Promise<AgentSessionStatus> {
    return await this.client.get_session_status(session_id, type);
  }

  /** Retry 仅转交原 Session 的控制屏障。 */
  async retry_model_step(session_id: string, type: string, input: import("@downcity/type").SessionModelRetryInput): Promise<import("@downcity/type").SessionModelRetryResult> {
    return await this.client.retry_model_step(session_id, type, input);
  }

  async respond(
    session_id: string,
    type: string,
    input: RespondSessionInteractionInput,
  ): Promise<SessionInteractionResult> {
    return await this.client.respond_session_interaction(session_id, type, input);
  }

  async close(): Promise<void> {
    await this.client.close();
  }
}
