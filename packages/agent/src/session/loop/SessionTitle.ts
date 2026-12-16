/**
 * Work Session 标题生成；是否写入由 SessionState 串行判定。
 *
 * 关键点（中文）
 * - session title 是 Agent 数据库 `sessions` 的字段，列表与详情都以它为准。
 * - title 默认允许为空；只有模型成功生成标题时才会写入。
 * - 当 title 仍为空时，后续执行链路可以再次尝试生成。
 */

import type { ModelClient } from "@downcity/type";
import {
  build_text_model_messages,
  generate_model,
} from "@/model/ModelGenerate.js";
import type { Logger } from "@/utils/logger/Logger.js";
import { normalize_session_title } from "@/session/storage/Metadata.js";
import type { SessionMessage } from "@downcity/type";
import { extract_session_message_text } from "@/session/messages/SessionMessageText.js";
import { session_input_facts } from "./SessionInputFacts.js";
import type { ModelRequestFailureReporter } from "@/types/model/ModelRequest.js";

const GENERATED_SESSION_TITLE_MAX_CHARS = 24;

function truncate_title(input: string, max_chars: number): string {
  const title = String(input || "").replace(/\s+/g, " ").trim();
  if (!title) return "";
  if (title.length <= max_chars) return title;
  return title.slice(0, max_chars).trimEnd();
}

/** 标题取首个可信 Prompt 的正文，工具 media 和恢复提示不作为会话主题。 */
export function resolve_first_prompt_text(message: SessionMessage): string {
  for (const fact of session_input_facts([message])) {
    const text = "role" in fact.input
      ? extract_session_message_text(fact.input)
      : fact.meta?.from ? fact.input.content.flatMap((part) => part.type === "text" ? [part.text] : []).join("\n").trim() : "";
    if (text) return text;
  }
  return "";
}

function normalize_generated_title(input: string): string | undefined {
  const first_line = String(input || "")
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean);
  const title = normalize_session_title(
    String(first_line || "")
      .replace(/^["'`“”‘’]+|["'`“”‘’]+$/g, "")
      .replace(/^标题[:：]\s*/i, "")
      .trim(),
  );
  return title
    ? truncate_title(title, GENERATED_SESSION_TITLE_MAX_CHARS)
    : undefined;
}

function summarize_title_error(error: unknown): {
  /**
   * 错误对象名称。
   */
  name: string | null;

  /**
   * 错误消息摘要。
   */
  message: string | null;

  /**
   * 字符串化后的错误摘要。
   */
  error: string;
} {
  const record =
    error && typeof error === "object" && !Array.isArray(error)
      ? (error as Record<string, unknown>)
      : {};
  return {
    name: typeof record.name === "string" ? record.name : null,
    message: typeof record.message === "string" ? record.message : null,
    error: String(error),
  };
}

async function log_session_title_diagnostic(input: {
  /**
   * 当前 session 标识。
   */
  session_id: string;

  /**
   * 日志级别。
   */
  level: "debug" | "warn";

  /**
   * 日志消息。
   */
  message: string;

  /**
   * 结构化日志字段。
   */
  details: Record<string, string | number | boolean | null | undefined>;

  /**
   * 当前 session 运行日志器。
   */
  logger?: Logger;
}): Promise<void> {
  if (!input.logger) return;
  try {
    await input.logger.log(input.level, input.message, {
      session_id: input.session_id,
      ...input.details,
    });
  } catch {
    // 关键点（中文）：标题诊断日志失败不能影响 session 主流程。
  }
}

/** 根据首条工作指令生成规范化后的会话标题。 */
export async function generate_session_title(input: {
  /**
   * 当前模型实例。
   */
  model: ModelClient;

  /**
   * 当前 session 标识。
   */
  session_id: string;

  /**
   * 当前模型展示标签；仅用于排障日志。
   */
  model_label?: string;

  /**
   * 首条工作指令文本。
   */
  prompt_text: string;

  /**
   * 当前 session 运行日志器。
   */
  logger?: Logger;

  /** 标题请求取消信号。 */
  signal?: AbortSignal;

  /** 可选的模型请求逐次失败通知入口。 */
  on_model_request_failure?: ModelRequestFailureReporter;
}): Promise<string | undefined> {
  try {
    const result = await generate_model(input.model, {
      messages: build_text_model_messages(
        "You generate concise work titles. Name the requested task, not the participants or workflow instructions. Output only the title, without quotes or explanation.",
        [
          "Summarize the work requested in this first input.",
          "Requirements: 3 to 12 Chinese characters or 2 to 6 English words; no period; no prefix.",
          "",
          input.prompt_text,
        ].join("\n"),
      ),
    }, {
      request_kind: "session_title",
      signal: input.signal,
      on_failure: input.on_model_request_failure,
    });
    const text = result.text;
    const generated_title = normalize_generated_title(text);
    if (!generated_title) {
      await log_session_title_diagnostic({
        logger: input.logger,
        session_id: input.session_id,
        level: "warn",
        message: "[agent] session_title.empty",
        details: {
          model_label: input.model_label || null,
          firstUserTextLength: input.prompt_text.length,
          rawTitleLength: String(text || "").length,
        },
      });
    }
    return generated_title;
  } catch (error) {
    const effective_error = error;
    await log_session_title_diagnostic({
      logger: input.logger,
      session_id: input.session_id,
      level: "warn",
      message: "[agent] session_title.generate_failed",
      details: {
        model_label: input.model_label || null,
        firstUserTextLength: input.prompt_text.length,
        ...summarize_title_error(effective_error),
      },
    });
    // 关键点（中文）：标题生成失败不能影响 session 主流程。
    return undefined;
  }
}
