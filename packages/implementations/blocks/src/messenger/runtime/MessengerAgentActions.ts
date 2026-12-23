/** Messenger 的 Bot 查询、外部目标发送与当前 IM 上下文 Actions。 */

import { create_action } from "@downcity/city/block";
import type { BlockActions } from "@downcity/city/block";
import { messenger_content_schema, messenger_target_fields } from "./MessengerContentSchema.js";
import { z } from "zod";
import type { MessengerRuntime } from "./MessengerRuntime.js";

const once_key_schema = z.string().trim().min(1).max(512);
const session_input = z.object({
  session_id: z.string().min(1).optional(),
}).strict();

/** 使用显式 Bot 和聊天地址发送；Bot 的 Agent 分配只负责输入路由。 */
export function create_messenger_agent_actions(
  resolve_runtime: () => MessengerRuntime,
): BlockActions {
  return ({
    context: create_action({
      description: "Read the current external chat conversation context.",
      returns:
        "conversation_id, account_id, external_chat_id, chat_type, thread_id, title, "
        + "agent_id, session_id, status, last_message_at",
      access: "read",
      input_schema: session_input,
      execute: async ({ context, input }) => {
        const session_id = input.session_id || context.snapshot.session_id || "";
        const conversation = session_id
          ? resolve_runtime().store.get_conversation_by_session(session_id)
          : null;
        if (!conversation || conversation.agent_id !== context.agent.id) {
          return { success: false, error: "Current Session is not a Messenger conversation" };
        }
        return { success: true, data: conversation as unknown as import("@downcity/city/block").BlockJsonValue };
      },
    }),
    accounts: create_action({
      description: "List configured Messenger Bot Accounts without credentials. Agent assignment only controls incoming chats.",
      returns: "accounts(account_id, name, provider, enabled, connection_state)",
      access: "read",
      input_schema: z.object({}).strict(),
      execute: async () => ({ success: true, data: resolve_runtime().list_outbound_accounts() }),
    }),
    targets: create_action({
      description: "List known external chat targets across Agents. These are addresses, not conversation histories; sending does not require a known target.",
      returns: "targets(account_id, chat_id, chat_type, thread_id, title, last_message_at)",
      access: "read",
      input_schema: z.object({ account_id: z.string().trim().min(1).optional() }).strict(),
      execute: async ({ input }) => ({
        success: true,
        data: resolve_runtime().store.list_conversations(input.account_id).map(conversation => ({
          account_id: conversation.account_id,
          chat_id: conversation.external_chat_id,
          chat_type: conversation.chat_type,
          ...(conversation.thread_id ? { thread_id: conversation.thread_id } : {}),
          ...(conversation.title ? { title: conversation.title } : {}),
          ...(conversation.last_message_at ? { last_message_at: conversation.last_message_at } : {}),
        })),
      }),
    }),
    receipt: create_action({
      description: "Read the existing Outbox receipt for this Agent, Workspace, destination and once_key. Never sends or retries.",
      returns: "delivery_id, status and optional external_message_id, or null if no entry exists",
      access: "read",
      input_schema: z.object({ ...messenger_target_fields, once_key: once_key_schema }).strict(),
      execute: async ({ context, input }) => ({
        success: true,
        data: resolve_runtime().read_receipt(context.agent.id, context.workspace?.id, input, input.once_key),
      }),
    }),
    send: create_action({
      description: "Send ordered text and attachments to a Bot Account and external chat. Wait up to 15 seconds for platform confirmation after enqueueing; future sends return immediately. No Session or Conversation ownership is required. Local files are read from the caller Workspace. For one text block, once_key reuses the first Outbox entry for this Agent, Workspace and destination.",
      returns: "outcome (confirmed by platform, scheduled, queued, unknown while pending, or unconfirmed requiring review), delivery_id, Outbox status, account_id, chat_id, optional thread_id and external_message_id. Never resend an uncertain result automatically.",
      access: "write",
      input_schema: z.object({
        ...messenger_target_fields,
        content: messenger_content_schema,
        once_key: once_key_schema.optional(),
        available_at: z.number().int().nonnegative().optional(),
      }).strict(),
      execute: async ({ context, input }) => {
        const delivery = await resolve_runtime().send_from_agent({
          ...input,
          agent_id: context.agent.id,
          workspace: context.workspace,
          abort_signal: context.call.abort_signal,
        });
        // success 表示操作已受理；本次平台结果由 outcome 表达，保留队列状态供程序核对。
        return {
          success: true,
          data: {
            ...delivery,
            account_id: input.account_id,
            chat_id: input.chat_id,
            ...(input.thread_id ? { thread_id: input.thread_id } : {}),
          },
        };
      },
    }),
    react: create_action({
      description: "Reliably enqueue a Telegram reaction using an explicit Bot Account, chat and platform message ID. The receipt is acceptance, not platform delivery.",
      returns: "delivery_id, status, account_id, chat_id",
      access: "write",
      input_schema: z.object({
        ...messenger_target_fields,
        message_id: z.string().trim().regex(/^[1-9]\d*$/, "Telegram message_id must be a positive integer"),
        emoji: z.string().min(1),
        is_big: z.boolean().optional(),
      }).strict(),
      execute: async ({ context, input }) => {
        try {
          const delivery = resolve_runtime().react_from_agent({ ...input, agent_id: context.agent.id });
          // 关键点（中文）：与 send 一致，返回值描述的是受理状态。
          return {
            success: true,
            data: {
              delivery_id: delivery.delivery_id,
              status: delivery.status,
              account_id: input.account_id,
              chat_id: input.chat_id,
            },
          };
        } catch (error) {
          return {
            success: false,
            error: error instanceof Error ? error.message : String(error),
          };
        }
      },
    }),
  }) as unknown as BlockActions;
}
