/**
 * Agent Chat TUI 顶部上下文栏。
 *
 * 固定展示 Agent、当前 Session 和模型；执行中的 working 状态归属 Assistant 消息流，
 * 避免把回复状态与对话内容分离到右上角。
 */

import { truncateToWidth, visibleWidth, type Component } from "@earendil-works/pi-tui";

import { t } from "@/shared/CliLocale.js";
import { display_text } from "../utils/text.js";
import { current_theme } from "@/city/agent/tui/theme/index.js";
import type { AppState } from "@/city/agent/tui/types.js";

/**
 * Agent Chat 顶部上下文组件。
 */
export class AgentHeaderComponent implements Component {
  private app_state: AppState;

  /** @param app_state 初始应用状态。 */
  constructor(app_state: AppState) {
    this.app_state = app_state;
  }

  /** @param app_state 最新应用状态。 */
  set_state(app_state: AppState): void {
    this.app_state = app_state;
  }

  /** Header 不维护 ANSI 渲染缓存。 */
  invalidate(): void {
    // 所有颜色均在 render 时从当前主题读取。
  }

  /**
   * 渲染顶部上下文栏。
   *
   * @param width 可用终端宽度。
   * @returns Header 行数组。
   */
  render(width: number): string[] {
    const safe_width = Math.max(1, width);
    const agent = this.app_state.agent_name;
    const title = display_text(this.app_state.session_title) || t({ zh: "未命名会话", en: "Untitled" });
    const model = display_text(this.app_state.model_label);
    const model_text = t({ zh: `模型：${model}`, en: `Model: ${model}` });
    const meta = current_theme.dim_fg("textMuted", model_text);
    const divider = current_theme.fg("border", "─".repeat(safe_width));
    // 优先保留 Agent 和会话；右侧模型放不下时独立成行，不随长标题一起截掉。
    const budget = Math.max(1, safe_width - 2);
    const name_width = Math.max(1, budget - 3 - Math.min(8, visibleWidth(title)));
    const name = current_theme.bold_fg("textStrong", truncateToWidth(agent, name_width, "…"));
    const prefix = ` ${name}${current_theme.dim_fg("textMuted", " · ")}`;
    const context = prefix + current_theme.fg("text", title);
    if (!model) return [truncateToWidth(context, safe_width, "…"), divider];
    const gap = safe_width - visibleWidth(context) - visibleWidth(meta) - 1;
    if (gap >= 3) return [context + " ".repeat(gap) + meta, divider];
    return [
      truncateToWidth(context, safe_width, "…"),
      truncateToWidth(` ${meta}`, safe_width, "…"),
      divider,
    ];
  }
}
