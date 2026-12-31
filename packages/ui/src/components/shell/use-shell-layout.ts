/** 三栏共用一份测量与用户意图。只在提交时保存设计宽度，窗口变化不得覆盖偏好。 */
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { ShellGeometryMeasurement, ShellResizeSnapshot } from "../../types/shell-geometry";
import { resolve_shell_geometry, SHELL_BAYBAR_DEFAULT_WIDTH, SHELL_SIDEBAR_DEFAULT_WIDTH, SHELL_WORKSPACE_PADDING } from "./shell-geometry";

/** 测量唯一的最外层窗口行；根字号变化也会重新计算全部尺寸。 */
function use_shell_measurement(): ShellGeometryMeasurement {
  const row_ref = useRef<HTMLDivElement>(null);
  const [measurement, set_measurement] = useState({ row_width: 0, scale: 1 });
  useLayoutEffect(() => {
    const row = row_ref.current;
    if (!row) return;
    const measure = () => {
      const row_width = row.getBoundingClientRect().width;
      const scale = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
      set_measurement((previous) => previous.row_width === row_width && previous.scale === scale ? previous : { row_width, scale });
    };
    measure();
    const observer = new ResizeObserver(measure);
    const root_observer = new MutationObserver(measure);
    observer.observe(row);
    root_observer.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
    return () => { observer.disconnect(); root_observer.disconnect(); };
  }, []);
  return { row_ref, ...measurement };
}

/** 安全读取有效偏好；坏值不参与布局。 */
function read_width(key: string, fallback: number): number {
  try {
    const value = Number(localStorage.getItem(key));
    return Number.isFinite(value) && value > 0 ? value : fallback;
  } catch { return fallback; }
}

/** 集中分配 Sidebar、Mainview 与 BayBar 的宽度、开关意图及自动隐藏。 */
export function use_shell_layout(baybar_requested: boolean, storage_key: string, options: {
  /** 无本地宽度偏好时使用的 Sidebar 初始宽度，单位为设计像素。 */
  sidebar_default_width?: number;
  /** 主区内常驻内容在正文之外需要的宽度，随展开状态更新，单位为设计像素。 */
  main_reserve?: number;
} = {}) {
  const { sidebar_default_width = SHELL_SIDEBAR_DEFAULT_WIDTH } = options;
  const left_key = `${storage_key}.sidebar_width`;
  const right_key = `${storage_key}.baybar_width`;
  const measurement = use_shell_measurement();
  const [sidebar_requested, set_sidebar_requested] = useState(true);
  const [preferences, set_preferences] = useState(() => ({
    left: read_width(left_key, Number.isFinite(sidebar_default_width) && sidebar_default_width > 0
      ? sidebar_default_width : SHELL_SIDEBAR_DEFAULT_WIDTH),
    right: read_width(right_key, SHELL_BAYBAR_DEFAULT_WIDTH),
  }));
  const [priority_side, set_priority_side] = useState<"left" | "right">("right");
  const [auto_collapsed_side, set_auto_collapsed_side] = useState<"left" | "right" | null>(null);
  const [resize_snapshot, set_resize_snapshot] = useState<ShellResizeSnapshot | null>(null);
  const snapshot_valid = resize_snapshot?.row_width === measurement.row_width && resize_snapshot.scale === measurement.scale;
  const geometry_input = {
    ...measurement,
    main_reserve: options.main_reserve,
    sidebar_preference: snapshot_valid && resize_snapshot.side === "right" && resize_snapshot.other_width > 0 ? Math.max(0, resize_snapshot.other_width / measurement.scale) : preferences.left,
    baybar_preference: snapshot_valid && resize_snapshot.side === "left" && resize_snapshot.other_width > 0 ? Math.max(0, resize_snapshot.other_width / measurement.scale - SHELL_WORKSPACE_PADDING) : preferences.right,
    sidebar_requested,
    baybar_requested,
    priority_side,
    auto_collapsed_side,
  };
  const geometry = resolve_shell_geometry(geometry_input);
  const request_panel = useCallback((side: "left" | "right") => {
    set_resize_snapshot(null);
    set_priority_side(side);
  }, []);
  const toggle_sidebar = useCallback(() => {
    const expand = geometry.sidebar_width === 0;
    if (expand) request_panel("left");
    else set_resize_snapshot(null);
    set_sidebar_requested(expand);
  }, [geometry.sidebar_width, request_panel]);
  useLayoutEffect(() => {
    if (measurement.row_width > 0) set_auto_collapsed_side(geometry.auto_collapsed_side);
  }, [geometry.auto_collapsed_side, measurement.row_width]);

  const set_panel_width = useCallback((side: "left" | "right", width: number, persist = false) => {
    // Sidebar 偏好保存完整宽度；BayBar 偏好不含右侧栏间距。
    const preference = Math.max(0, width / measurement.scale - (side === "left" ? 0 : SHELL_WORKSPACE_PADDING));
    set_resize_snapshot((previous) => previous?.row_width === measurement.row_width && previous.scale === measurement.scale && previous.side === side
      ? previous : { row_width: measurement.row_width, scale: measurement.scale, side, other_width: side === "left" ? geometry.baybar_width : geometry.sidebar_width });
    set_preferences((previous) => ({ ...previous, [side]: preference }));
    if (!persist) return;
    // 只在拖拽结束或键盘提交时保存；存储不可用也不阻断本次调整。
    try { localStorage.setItem(side === "left" ? left_key : right_key, String(preference)); } catch { /* 内存偏好仍有效。 */ }
  }, [geometry.baybar_width, geometry.sidebar_width, measurement.row_width, measurement.scale, left_key, right_key]);
  const sidebar_collapsed = geometry.sidebar_width === 0;
  const baybar_collapsed = geometry.baybar_width === 0;
  const reset_resize = useCallback(() => set_resize_snapshot(null), []);
  return { ...measurement, ...geometry, sidebar_collapsed, baybar_collapsed, toggle_sidebar,
    request_panel, reset_resize, set_panel_width };
}
