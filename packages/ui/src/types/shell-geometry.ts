/** 左侧工作区与右侧 BayBar 的统一宽度预算；输出均为浏览器 CSS 像素。 */
import type { RefObject } from "react";

export interface ShellGeometryInput {
  /** 整个窗口行的总宽度，包含工作区外围留白与展开后的 BayBar。 */
  row_width: number;
  /** 根字号相对于 16px 的密度比例。 */
  scale: number;
  /** 主区内部常驻工具或导航的额外预留宽度（设计像素），不包含正文下限。 */
  main_reserve?: number;
  /** Sidebar 业务区域的用户宽度偏好（设计像素）。 */
  sidebar_preference: number;
  /** BayBar 用户宽度偏好（设计像素）。 */
  baybar_preference: number;
  /** 用户是否希望显示 Sidebar。 */
  sidebar_requested: boolean;
  /** 用户是否希望显示 BayBar。 */
  baybar_requested: boolean;
  /** 最近一次明确请求展开的面板；空间不足时该侧优先保留。 */
  priority_side: "left" | "right";
  /** 上次因空间不足自动折叠的面板，仅用于恢复余量判断，不代表手动关闭。 */
  auto_collapsed_side: "left" | "right" | null;
}

export interface ShellGeometry {
  /** Sidebar 整体展示宽度，包含资源列表与业务目录；关闭时为零。 */
  sidebar_width: number;
  /** BayBar 当前展示宽度；手动关闭、自动退让或无可用空间时为零。 */
  baybar_width: number;
  /** 为最近展开的一侧让出空间的面板；用户原有开关意图保持不变。 */
  auto_collapsed_side: "left" | "right" | null;
  /** Sidebar 当前可拖动的最大宽度。 */
  sidebar_max: number;
  /** BayBar 当前可拖动的最大宽度。 */
  baybar_max: number;
  /** Sidebar 在当前窗口可支持的最小调宽尺寸，极窄时随空间收窄。 */
  sidebar_min: number;
  /** BayBar 在当前窗口可支持的最小调宽尺寸，极窄时与正文共同收窄。 */
  baybar_min: number;
  /** Mainview 的保留宽度；窄窗口下随 Sidebar 之外的剩余空间缩小。 */
  main_min: number;
}

export interface ShellResizeSnapshot {
  /** 拖拽开始时的窗口行宽，窗口改变后快照失效。 */
  row_width: number;
  /** 拖拽开始时的界面密度，缩放改变后快照失效。 */
  scale: number;
  /** 当前调整的面板身份：left 为 Sidebar，right 为 BayBar。 */
  side: "left" | "right";
  /** 另一侧当时的实际展示宽度；拖拽期间保持它稳定。 */
  other_width: number;
}

export interface ShellGeometryMeasurement {
  /** 只绑定最外层窗口行，不测量工作区表面或单个面板。 */
  row_ref: RefObject<HTMLDivElement | null>;
  /** 当前测得的行宽。 */
  row_width: number;
  /** 根字号密度。 */
  scale: number;
}
