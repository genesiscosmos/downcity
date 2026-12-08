/**
 * 胶囊控件的共享选中背景：横向分段器和纵向导航使用相同的测量与隐藏规则。
 * 背景相对根容器定位，通过视口坐标与捕获滚动同步独立列表；离开列表视口时隐藏背景。
 * 首次显示、尺寸变化与选项切换均直接定位。
 */

import { useCallback, useLayoutEffect, useRef } from "react";
import type { SelectionIndicatorLayout } from "../types/selection-indicator";

/** 共享选中背景样式；位置和显隐直接切换。 */
const selection_indicator_base_class_name = "pointer-events-none absolute left-0 top-0 z-0 opacity-0 transition-none";

/** 胶囊分段控件的默认圆角；不改变已有控件的视觉契约。 */
export const selection_indicator_class_name = `${selection_indicator_base_class_name} rounded-full bg-[var(--pill-selected,var(--surface-emphasis))]`;

/** 普通导航控件的主题圆角，与胶囊共享测量机制。 */
export const selection_indicator_control_class_name = `${selection_indicator_base_class_name} rounded-control bg-[var(--pill-selected,var(--surface-emphasis))]`;

/** 测量当前选项；选项列表变化时重新观察尺寸，不干预调用方的导航或键盘语义。 */
export function use_selection_indicator<Element extends HTMLElement>(
  active_value: string | undefined,
  options: readonly unknown[],
  option_selector: string,
  active_selector: string,
  // 左对齐、固定标签宽度的顶栏可跳过容器缩放；选项变化仍重新定位，其余控件默认观察。
  observe_group_resize = true,
) {
  const group_ref = useRef<Element>(null);
  const indicator_ref = useRef<HTMLSpanElement>(null);
  const layout_ref = useRef<SelectionIndicatorLayout | null>(null);
  const update_indicator = useCallback(() => {
    const group = group_ref.current;
    const indicator = indicator_ref.current;
    if (!group || !indicator) return;
    const active_option = group.querySelector<HTMLElement>(active_selector);
    if (active_value === undefined || !active_option || active_option.offsetWidth === 0 || active_option.offsetHeight === 0 || active_option.getClientRects().length === 0) {
      indicator.style.opacity = "0";
      layout_ref.current = null;
      return;
    }
    const group_rect = group.getBoundingClientRect();
    const option_rect = active_option.getBoundingClientRect();
    const scroll_rect = active_option.closest<HTMLElement>("[data-selection-scroll]")?.getBoundingClientRect();
    if (scroll_rect && (option_rect.top < scroll_rect.top || option_rect.bottom > scroll_rect.bottom)) {
      indicator.style.opacity = "0";
      layout_ref.current = null;
      return;
    }
    const next_layout: SelectionIndicatorLayout = {
      value: active_value,
      left: option_rect.left - group_rect.left + group.scrollLeft,
      top: option_rect.top - group_rect.top + group.scrollTop,
      width: active_option.offsetWidth,
      height: active_option.offsetHeight,
    };
    const previous_layout = layout_ref.current;
    // 重复尺寸通知无需再次写入相同几何。
    if (previous_layout
      && previous_layout.value === next_layout.value
      && previous_layout.left === next_layout.left
      && previous_layout.top === next_layout.top
      && previous_layout.width === next_layout.width
      && previous_layout.height === next_layout.height) return;
    indicator.style.width = `${next_layout.width}px`;
    indicator.style.height = `${next_layout.height}px`;
    indicator.style.transform = `translate3d(${next_layout.left}px, ${next_layout.top}px, 0)`;
    indicator.style.opacity = "1";
    layout_ref.current = next_layout;
  }, [active_value, active_selector]);

  useLayoutEffect(() => {
    update_indicator();
    const group = group_ref.current;
    if (!group) return;
    const resize_observer = new ResizeObserver(update_indicator);
    if (observe_group_resize) resize_observer.observe(group);
    group.querySelectorAll<HTMLElement>(option_selector).forEach((option) => resize_observer.observe(option));
    group.addEventListener("scroll", update_indicator, true);
    return () => {
      resize_observer.disconnect();
      group.removeEventListener("scroll", update_indicator, true);
    };
  }, [options, option_selector, update_indicator, observe_group_resize]);

  return { group_ref, indicator_ref };
}
