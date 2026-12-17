/**
 * Agent Chat TUI 底部操作栏。
 *
 * Header 已承担 Session 与运行上下文，本组件只展示当前可执行操作；当用户离开
 * transcript 底部时，优先展示历史阅读状态和返回最新消息的方法。
 */

import { t } from "@/shared/CliLocale.js";
import { visibleWidth, truncateToWidth, type Component } from "@earendil-works/pi-tui";

import { current_theme } from "@/city/agent/tui/theme/index.js";
import type { AppState } from "@/city/agent/tui/types.js";

/**
 * 输入框下方的操作与 transcript 滚动状态栏。
 */
export class ChatFooterComponent implements Component {
  private app_state: AppState;

  /** @param app_state 初始应用状态。 */
  constructor(app_state: AppState, private readonly editor_active = () => true) {
    this.app_state = app_state;
  }

  /** @param app_state 最新应用状态。 */
  set_state(app_state: AppState): void {
    this.app_state = app_state;
  }

  /** 操作栏不维护 ANSI 渲染缓存。 */
  invalidate(): void {
    // 所有颜色均在 render 时从当前主题读取。
  }

  /**
   * 渲染当前最重要的操作提示。
   *
   * @param width 可用终端宽度。
   * @returns 单行操作提示。
   */
  render(width: number): string[] {
    // 内联面板自带操作提示，此时 Enter 并不发送消息。
    if (!this.editor_active() || width <= 0) return [];
    const offset = this.app_state.transcript_scroll_offset;
    const queuing = this.app_state.live_execution || this.app_state.prompt_pending;
    const transition = this.app_state.session_transition;
    const compact = width < 48;
    const exit = compact ? t({ zh: "Ctrl+C 退出", en: "Ctrl+C exit" }) : t({ zh: "Ctrl+C 退出聊天", en: "Ctrl+C exit chat" });
    const items = transition
      ? [transition_hint(transition), exit, t({ zh: "草稿不会自动发送", en: "Drafts won't send automatically" })]
      : offset > 0
      ? [
          t({ zh: "Ctrl+L 回到最新", en: "Ctrl+L latest" }),
          t({ zh: `↑ 历史 · ${offset} 行`, en: `↑ HISTORY · ${offset} lines` }),
          t({ zh: "PgUp/PgDn 翻页", en: "PgUp/PgDn page" }),
        ]
      : [
          queuing ? t({ zh: compact ? "Enter 排队" : "Enter 加入队列", en: "Enter queue" }) : t({ zh: "Enter 发送", en: "Enter send" }),
          exit,
          t({ zh: "Ctrl+J 换行", en: "Ctrl+J newline" }),
          "/help",
          ...(!queuing ? ["/session"] : []),
        ];
    // 按实际列宽逐项放入，不展示被截断的组合键或半句提示。
    let hint = current_theme.fg(transition || offset || queuing ? "primary" : "text", items[0]);
    const gap = width < 25 ? " " : compact ? "  " : "   ";
    for (const item of items.slice(1)) {
      if (visibleWidth(hint) + visibleWidth(item) + gap.length + 1 <= width) {
        hint += current_theme.dim_fg("textMuted", gap + item);
      }
    }
    return [truncateToWidth(` ${hint}`, width, "…")];
  }
}

/** 会话还不能接收消息时，提示等待原因或下一步操作。 */
function transition_hint(transition: NonNullable<AppState["session_transition"]>): string {
  switch (transition) {
    case "creating": return t({ zh: "正在新建…", en: "Creating…" });
    case "opening": return t({ zh: "正在打开…", en: "Opening…" });
    case "create_failed": return t({ zh: "Esc 返回原会话", en: "Esc back to chat" });
    case "open_failed": return t({ zh: "Ctrl+R 重试", en: "Ctrl+R retry" });
  }
}
