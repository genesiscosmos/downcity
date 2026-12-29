/**
 * 目标 Agent DB 的只读投影；元数据、消息和配置独立查询。
 * 所有视图操作重新校验记录身份和归档状态，防止归档重建后旧活动地址读到新记录。
 */
import { normalize_session_descriptor } from "@downcity/type";
import { read_session_selection } from "../SessionModelSelection.js";
import type { AgentSessionRecord, AgentSessionConfigurationRow } from "@/types/store/AgentSessionDatabase.js";
import type { AgentSessionRuntimeLease } from "@/types/store/AgentSessionRuntime.js";
import type { AgentSessionMessagePage } from "@/types/store/AgentSessionMessages.js";
import type { SessionReadView } from "@/types/store/SessionReadView.js";
import type { SessionHistoryMeta } from "@/types/store/SessionHistoryMeta.js";
import type { AgentSessionSummary } from "@/types/agent/SessionTypes.js";
import type { SessionMessage } from "@downcity/type";
import { summarize_session_tool } from "../../messages/SessionToolSummary.js";
import type { InteractionRead } from "./AgentInteractionQuery.js";
import type { AgentInteraction } from "@/types/agent/AgentInteractions.js";
import { decode_session_record } from "./AgentSessionRelations.js";

/** 小字段事实投影，列表不 JOIN configuration 或正文。 */
export function project_agent_session_record(agent_id: string, row: AgentSessionRecord): AgentSessionSummary {
  return { id: row.session_id,
    ...normalize_session_descriptor(decode_session_record(row)), message_count: row.message_count,
    created_at: row.created_at, updated_at: row.updated_at,
    ...(typeof row.archived_at === "number" ? { archived_at: row.archived_at } : {}),
    ...(row.last_turn_finished_at === null ? {} : { last_turn_finished_at: row.last_turn_finished_at }),
    ...(row.title ? { title: row.title } : {}), ...(row.preview_text ? { preview_text: row.preview_text } : {}),
    ...(row.workspace_id ? { workspace_id: row.workspace_id } : {}), ...(row.model_label ? { model_label: row.model_label } : {}),
  };
}

/** 同库记录投影为领域元数据，只有执行配置读取显式传入时才包含大字段相关配置。 */
export function project_agent_session_metadata(agent_id: string, row: AgentSessionRecord, configuration?: AgentSessionConfigurationRow): SessionHistoryMeta {
  const { id, ...summary } = project_agent_session_record(agent_id, row);
  return { ...summary, session_id: id, agent_id, v: 2, timezone: row.timezone, updated_at: row.updated_at,
    ...(configuration?.execution_profile ? { execution_profile: JSON.parse(configuration.execution_profile) } : {}),
  };
}

/** 保留精确记录引用，不恢复 Session 或执行环境。 */
export function agent_session_read_view(lease: AgentSessionRuntimeLease, agent_id: string, row: AgentSessionRecord, summarize?: import("@downcity/type").SessionToolSummarizer): SessionReadView {
  const archived = Boolean(row.archived);
  const assert_record = async () => {
    const current = await lease.read<AgentSessionRecord | null>({ command: "find", address: archived
      ? { archived: true, session_id: row.session_id }
      : { archived: false, type: row.type, session_id: row.session_id } });
    if (!current || current.session_id !== row.session_id) throw new Error("session_address_changed");
  };
  return {
    session_id: row.session_id, metadata: project_agent_session_metadata(agent_id, row), archived,
    configuration: async () => {
      await assert_record();
      const config = await lease.read<AgentSessionConfigurationRow>({ command: "configuration", session_id: row.session_id });
      const selection = config.model_selection ? read_session_selection(JSON.parse(config.model_selection)) : undefined;
      const context_window = selection?.context_window;
      return {
        ...(selection ? { model: selection.config } : {}),
        ...(context_window === undefined ? {} : { context_window }),
        ...(config.execution_profile ? { execution_profile: JSON.parse(config.execution_profile) } : {}),
      };
    },
    part: async (part_id, message_id) => {
      if (typeof part_id !== "string" || !part_id.trim() || (message_id !== undefined && (typeof message_id !== "string" || !message_id.trim()))) {
        throw new Error("session_part_address_invalid");
      }
      return await lease.read<SessionMessage["parts"][number]>({ command: "part", session_id: row.session_id, archived, part_id, message_id });
    },
    messages: async (input) => {
      await assert_record();
      const detail = input?.detail ?? "full";
      if (detail !== "full" && detail !== "summary") throw new Error("session_message_detail_invalid");
      const limit = input?.limit ?? 50;
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) throw new Error("session_message_page_limit_invalid");
      const page = await lease.read<AgentSessionMessagePage>({ command: "messages", session_id: row.session_id,
        input: { before_sequence: input?.before_sequence, limit: limit + 1 } });
      const has_more = page.items.length > limit;
      const items = has_more ? page.items.slice(1) : page.items;
      if (detail === "summary") {
        for (const message of items) {
          if (message.role !== "agent") continue;
          message.parts = message.parts.map(part => part.type === "tool" ? summarize_session_tool(part, summarize) : part);
        }
      }
      const start_sequence = items[0]?.sequence;
      const end_sequence = items.at(-1)?.sequence;
      return { items, total: page.total, has_more,
        ...(start_sequence === undefined ? {} : { start_sequence }), ...(end_sequence === undefined ? {} : { end_sequence }),
        ...(has_more && start_sequence !== undefined ? { next_before_sequence: start_sequence } : {}),
      };
    },
    read_context_usage: async () => {
      await assert_record();
      return await lease.read({ command: "context_usage", session_id: row.session_id });
    },
    interactions: async () => {
      await assert_record();
      const operation: InteractionRead = { command: "pending_records", session_id: row.session_id };
      return (await lease.read<AgentInteraction[]>(operation)).map(entry => entry.interaction.request);
    },
  };
}
