/**
 * Shell 单次宽度预算：外层统一扣除左右窗口留白，内部再分配 Sidebar、Mainview 与 BayBar。
 * BayBar 分配宽度包含左侧栏间距，偏好和业务最小宽度只描述内容，收起时整列归零。
 * 只读取窗口、宽度偏好、用户意图与上次自动折叠记录，不测量动画值。
 * 最近明确展开的面板优先保留，三列放不下时另一侧自动退让，恢复保留 48px 余量。
 * 两侧共用相同分配过程，极窄时当前面板与正文共同收窄，始终采用普通布局。
 */
import type { ShellGeometry, ShellGeometryInput } from "../../types/shell-geometry";

/** 三栏贴边，共用窗口的全部可用宽度。 */
export const SHELL_WORKSPACE_PADDING = 0;
/** Sidebar 的最小业务宽度，不含窗口控件安全区。 */
export const SHELL_SIDEBAR_MIN_WIDTH = 240;
/** Sidebar 的默认业务宽度。 */
export const SHELL_SIDEBAR_DEFAULT_WIDTH = 288;
/** 右侧 BayBar 的宽度：最小与默认值；上限由窗口实时分配。 */
export const SHELL_BAYBAR_MIN_WIDTH = 280;
export const SHELL_BAYBAR_DEFAULT_WIDTH = 320;

/**
 * 正文的最小宽度（设计 px）。
 *
 * 这是「给正文保留多少」的唯一来源：拖宽右栏时被限制的是正文的下限，不是右栏的上限。
 * Shell 根据窗口实际宽度分配正文下限，右栏上限与窄窗口断点都从它推导。
 *
 * 消息列在 360px 以下会频繁折行，因此正文下限独立于右侧辅助面板。
 */
export const SHELL_MAIN_VIEW_MIN_WIDTH = 360;

/** 一次性计算三列布局的宽度预算与拖拽边界；输出可直接用于 CSS。 */
export function resolve_shell_geometry(input: ShellGeometryInput): ShellGeometry {
  const scale = input.scale;
  const row_width = Math.max(0, input.row_width);
  const available_width = Math.max(0, row_width - SHELL_WORKSPACE_PADDING * 2 * scale);
  const reserve = input.main_reserve ?? 0;
  const main_target = (SHELL_MAIN_VIEW_MIN_WIDTH + (Number.isFinite(reserve) ? Math.max(0, reserve) : 0)) * scale;
  const sidebar_target = SHELL_SIDEBAR_MIN_WIDTH * scale;
  const baybar_target = (SHELL_BAYBAR_MIN_WIDTH + SHELL_WORKSPACE_PADDING) * scale;
  const restore_gap = 48 * scale;
  const requested = { left: input.sidebar_requested, right: input.baybar_requested };
  const minimum = { left: sidebar_target, right: baybar_target };
  const preferred = {
    left: Math.max(sidebar_target, input.sidebar_preference * scale),
    right: Math.max(baybar_target, (input.baybar_preference + SHELL_WORKSPACE_PADDING) * scale),
  };
  // 优先侧已手动关闭时，把仍希望打开的一侧当作本次分配主侧。
  const primary = requested[input.priority_side] ? input.priority_side : input.priority_side === "left" ? "right" : "left";
  const secondary = primary === "left" ? "right" : "left";
  const both_requested = requested.left && requested.right;
  const auto_collapsed_side = both_requested
    && available_width < sidebar_target + main_target + baybar_target + (input.auto_collapsed_side ? restore_gap : 0)
    ? secondary : null;
  const secondary_width = requested[secondary] && auto_collapsed_side !== secondary
    ? Math.min(preferred[secondary], Math.max(0, available_width - main_target - minimum[primary])) : 0;
  const content_width = available_width - secondary_width;
  // 不足以保住面板与正文舒适下限时共同收窄，避免任意一侧被直接压到零。
  const main_min = requested[primary]
    ? Math.min(main_target, Math.max(content_width - minimum[primary], content_width / 2))
    : content_width;
  const primary_width = requested[primary] ? Math.min(preferred[primary], content_width - main_min) : 0;
  const sidebar_width = primary === "left" ? primary_width : secondary_width;
  const baybar_width = primary === "right" ? primary_width : secondary_width;
  return {
    sidebar_width, baybar_width, auto_collapsed_side,
    sidebar_min: Math.min(sidebar_target, available_width - main_min - baybar_width),
    baybar_min: Math.min(baybar_target, available_width - main_min - sidebar_width),
    main_min,
    sidebar_max: Math.max(sidebar_width, available_width - main_min - baybar_width),
    baybar_max: Math.max(baybar_width, available_width - main_min - sidebar_width),
  };
}
