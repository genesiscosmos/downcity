/**
 * Session 内联选择器。
 *
 * 关键点（中文）
 * - 位于输入框下方，不遮挡 transcript。
 * - 根据实际行数展开，标题与预览按终端宽度分配空间。
 * - 选中指针为 `❯ `，当前项行尾标记 ` ← current`。
 * - 支持标题和 ID 实时搜索，Esc 先清空搜索再取消。
 */

import {
  decodeKittyPrintable,
  matchesKey,
  Key,
  truncateToWidth,
  visibleWidth,
  type Component,
  type Focusable,
} from "@earendil-works/pi-tui";

import { t } from "@/shared/CliLocale.js";
import { SESSION_PICKER_MAX_VISIBLE } from "@/city/agent/tui/constant/rendering.js";
import { CURRENT_MARK, SELECT_POINTER } from "@/city/agent/tui/constant/symbols.js";
import { current_theme } from "@/city/agent/tui/theme/index.js";
import { formatRelativeTime } from "@/city/agent/tui/utils/time.js";
import { singleLine, session_list_title, display_text } from "@/city/agent/tui/utils/text.js";
import { resolve_tui_visible_scroll } from "@/shared/tui/TuiText.js";
import type { AgentChatSessionSummaryView } from "@/city/agent/AgentChatTypes.js";

const BORDER_HORIZONTAL = "─";
const ELLIPSIS = "…";
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * Session 选择结果。
 */
export interface SessionPickerResult {
  /** 结果类型。 */
  kind: "create" | "session";
  /** 选中的 session_id，create 时为 undefined。 */
  session_id?: string;
}

interface SessionItem {
  /** 业务值。 */
  value: string;
  /** 主标题。 */
  label: string;
  /** 右侧描述。 */
  description: string;
  /** 是否是当前生效 session。 */
  is_current: boolean;
  /** 是否代表“新建 session”选项。 */
  is_create: boolean;
}

/**
 * Session 选择器。
 */
export class SessionPickerComponent implements Component, Focusable {
  private items: SessionItem[];
  private filtered_items: SessionItem[];
  private current_session_id: string;
  private selected_index = 0;
  private scroll_offset = 0;
  private query = "";
  private loading: boolean;
  private max_visible: number;
  private on_select: (result: SessionPickerResult) => void;
  private on_cancel: () => void;

  focused = false;

  /**
   * @param sessions 远程 session 摘要列表。
   * @param current_session_id 当前生效的 session_id。
   * @param on_select 选中回调。
   * @param on_cancel 取消回调。
   * @param max_visible 最大可见项数。
   */
  constructor(params: {
    /** 列表尚在读取时允许提前输入搜索词，但不能提交选择。 */
    loading?: boolean;
    sessions: AgentChatSessionSummaryView[];
    current_session_id: string;
    on_select: (result: SessionPickerResult) => void;
    on_cancel: () => void;
    max_visible?: number;
  }) {
    this.loading = params.loading ?? false;
    this.current_session_id = params.current_session_id;
    this.on_select = params.on_select;
    this.on_cancel = params.on_cancel;
    this.max_visible = Math.max(1, params.max_visible ?? SESSION_PICKER_MAX_VISIBLE);
    this.items = this.build_items(params.sessions);
    this.filtered_items = [...this.items];
    this.select_current();
  }

  /**
   * 刷新列表数据。
   *
   * @param sessions 新的 session 列表。
   * @param current_session_id 当前 session_id。
   */
  refresh(sessions: AgentChatSessionSummaryView[], current_session_id: string): void {
    this.current_session_id = current_session_id;
    const selected = this.loading ? undefined : this.filtered_items[this.selected_index]?.value;
    this.loading = false;
    this.items = this.build_items(sessions);
    this.apply_filter(selected);
  }

  /**
   * 无缓存需要清理。
   */
  invalidate(): void {
    // 列表项文本不依赖 ANSI 缓存。
  }

  /**
   * 处理键盘输入。
   *
   * @param data pi-tui 输入数据。
   */
  handleInput(data: string): void {
    if (matchesKey(data, Key.up)) {
      this.move_selection(-1);
      return;
    }
    if (matchesKey(data, Key.down)) {
      this.move_selection(1);
      return;
    }
    if (matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown)) {
      const delta = matchesKey(data, Key.pageUp) ? -this.max_visible : this.max_visible;
      this.selected_index = Math.max(0, Math.min(this.filtered_items.length - 1, this.selected_index + delta));
      return;
    }
    if (matchesKey(data, Key.enter)) {
      if (!this.loading) this.confirm_selection();
      return;
    }
    if (matchesKey(data, Key.escape) || matchesKey(data, "ctrl+c")) {
      if (this.query.length > 0) {
        this.query = "";
        this.apply_filter();
      } else {
        this.on_cancel();
      }
      return;
    }
    if (matchesKey(data, Key.backspace)) {
      if (this.query.length > 0) {
        // 按用户可见字符删除，避免拆开表情或组合字符。
        const last = graphemes.segment(this.query).containing(this.query.length - 1);
        this.query = this.query.slice(0, last?.index ?? 0);
        this.apply_filter();
      }
      return;
    }
    const pasted = data.startsWith("\u001B[200~") && data.endsWith("\u001B[201~");
    const text = pasted ? singleLine(data.slice(6, -6)) : decodeKittyPrintable(data) ?? data;
    // 接收输入法一次提交的多个字符，但不把控制键序列写进搜索框。
    if (text && !/\p{Cc}/u.test(text) && this.query.length + text.length <= 512) {
      this.query += text;
      this.apply_filter();
    }
  }

  /**
   * 渲染内联选择器。
   *
   * @param width 可用宽度。
   * @returns 渲染后的行数组。
   */
  render(width: number): string[] {
    const safe_width = Math.max(0, width);
    if (safe_width <= 0) {
      return [""];
    }

    const inner_width = Math.max(1, safe_width - 2);
    const total = this.filtered_items.length;
    const position = total > this.max_visible ? ` · ${this.selected_index + 1}/${total}` : "";
    const title = this.query
      ? t({ zh: `搜索：${this.query}`, en: `Search: ${this.query}` })
      : t({ zh: "会话 · 输入关键词搜索", en: "Sessions · type to search" });
    const lines = [
      current_theme.fg("border", BORDER_HORIZONTAL.repeat(safe_width)),
      current_theme.bold_fg("primary", ` ${title}${position}`),
    ];
    const cancel = this.query ? t({ zh: "Esc 清空", en: "Esc clear" }) : t({ zh: "Esc 返回", en: "Esc back" });
    if (this.loading) {
      const loading = safe_width < 32 ? t({ zh: "读取中…", en: "Loading…" }) : t({ zh: "正在读取会话…", en: "Loading sessions…" });
      lines.push(current_theme.fg("textMuted", ` ${loading} · ${cancel}`));
      return lines.map((line) => truncateToWidth(line, safe_width, ELLIPSIS));
    }
    for (const item of this.get_visible_items()) lines.push(this.render_item(item, inner_width));
    if (!total) lines.push(current_theme.fg("textMuted", `  ${t({ zh: "没有匹配的会话", en: "No matching sessions" })}`));
    const selected = this.filtered_items[this.selected_index];
    const confirm = selected?.is_create ? t({ zh: "Enter 新建", en: "Enter create" })
      : selected?.is_current ? t({ zh: "Enter 返回", en: "Enter back" }) : t({ zh: "Enter 打开", en: "Enter open" });
    // 操作提示按完整按键放入；窄屏优先保留取消和确认。
    let hints = ` ${cancel}`;
    if (selected) {
      for (const item of [confirm, t({ zh: "↑↓ 选择", en: "↑↓ move" }), ...(total > this.max_visible ? ["PgUp/PgDn"] : [])]) {
        if (visibleWidth(`${hints} · ${item}`) <= safe_width) hints += ` · ${item}`;
      }
    }
    lines.push(current_theme.dim_fg("textMuted", hints));
    return lines.map((line) => truncateToWidth(line, safe_width, ELLIPSIS));
  }

  private build_items(sessions: AgentChatSessionSummaryView[]): SessionItem[] {
    const create_item: SessionItem = {
      value: "__create__",
      label: t({ zh: "+ 新建会话", en: "+ New session" }),
      description: "",
      is_current: false,
      is_create: true,
    };

    const session_items = sessions
      .map((session) => ({
        value: session.id,
        label: session_list_title(session.title, session.preview_text),
        description: this.build_session_description(session),
        is_current: session.id === this.current_session_id,
        is_create: false,
      }));

    return [create_item, ...session_items];
  }

  private build_session_description(session: AgentChatSessionSummaryView): string {
    const count = session.message_count;
    const parts = [t({ zh: `${count} 条`, en: `${count} msg` })];
    if (session.executing) parts.unshift(t({ zh: "运行中", en: "running" }));
    if (session.updated_at) parts.push(formatRelativeTime(session.updated_at));
    const title = display_text(session.title);
    const preview = display_text(session.preview_text);
    if (title && preview && preview !== title) parts.push(preview);
    return parts.filter(Boolean).join(" · ");
  }

  /** 默认定位当前会话，避免直接回车意外创建会话。 */
  private select_current(): void {
    const current = this.filtered_items.findIndex((item) => item.is_current);
    this.selected_index = current >= 0 ? current : this.filtered_items.length > 1 ? 1 : 0;
  }

  /** 搜索只返回已有会话；刷新列表时按 ID 保持用户所在行。 */
  private apply_filter(selected?: string): void {
    const query = this.query.trim().normalize().toLowerCase();
    this.filtered_items = this.query ? this.items.filter((item) =>
      !item.is_create && (item.label.normalize().toLowerCase().includes(query) || item.value.toLowerCase().includes(query)),
    ) : [...this.items];
    const previous = this.filtered_items.findIndex((item) => item.value === selected);
    if (previous >= 0) this.selected_index = previous;
    else if (this.query) this.selected_index = 0;
    else this.select_current();
    this.scroll_offset = resolve_tui_visible_scroll({
      selected_index: this.selected_index,
      scroll_offset: this.scroll_offset,
      viewport_height: this.max_visible,
      item_count: this.filtered_items.length,
    });
  }

  private get_visible_items(): SessionItem[] {
    const total = this.filtered_items.length;
    if (total <= this.max_visible) {
      this.scroll_offset = 0;
      return this.filtered_items;
    }
    this.scroll_offset = resolve_tui_visible_scroll({
      selected_index: this.selected_index,
      scroll_offset: this.scroll_offset,
      viewport_height: this.max_visible,
      item_count: total,
    });
    return this.filtered_items.slice(this.scroll_offset, this.scroll_offset + this.max_visible);
  }

  private move_selection(direction: number): void {
    if (this.filtered_items.length === 0) {
      return;
    }
    const next = this.selected_index + direction;
    if (next < 0) {
      this.selected_index = this.filtered_items.length - 1;
    } else if (next >= this.filtered_items.length) {
      this.selected_index = 0;
    } else {
      this.selected_index = next;
    }
    this.scroll_offset = resolve_tui_visible_scroll({
      selected_index: this.selected_index,
      scroll_offset: this.scroll_offset,
      viewport_height: this.max_visible,
      item_count: this.filtered_items.length,
    });
  }

  private confirm_selection(): void {
    const item = this.filtered_items[this.selected_index];
    if (!item) {
      return;
    }
    if (item.is_create) {
      this.on_select({ kind: "create" });
    } else {
      this.on_select({ kind: "session", session_id: item.value });
    }
  }

  /** 当前标记独占预算，窄屏先省略预览，再缩短标题。 */
  private render_item(item: SessionItem, inner_width: number): string {
    const selected = this.filtered_items[this.selected_index] === item;
    const pointer = selected ? current_theme.fg("primary", `${SELECT_POINTER} `) : "  ";
    const available = Math.max(1, inner_width - visibleWidth(pointer));
    const current = item.is_current
      ? (available < 16 ? " ←" : ` ${t({ zh: "← 当前", en: CURRENT_MARK })}`)
      : "";
    const detail_width = available >= 40 && item.description ? Math.floor(available * 0.42) : 0;
    const label_width = Math.max(1, available - visibleWidth(current) - (detail_width ? detail_width + 2 : 0));
    const text = truncateToWidth(item.label, label_width, ELLIPSIS);
    const label = selected ? current_theme.bold_fg("primary", text) : current_theme.fg("text", text);
    const left = pointer + label + current_theme.dim_fg("textMuted", current);
    if (!detail_width) return left;
    const gap = Math.max(2, inner_width - visibleWidth(left) - detail_width);
    return left + " ".repeat(gap) + current_theme.dim_fg("textMuted", truncateToWidth(item.description, detail_width, ELLIPSIS));
  }
}
