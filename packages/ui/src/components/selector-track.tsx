"use client";

/**
 * Selector 与 Tabs 共用的水平折叠布局。菜单按钮与单选组 / 标签列表并列，独立接受键盘焦点。
 * 原选项始终挂载，由 Base UI 维护表单、受控值和面板关联；菜单只代理原选项的点击。
 */
import { Children, createContext, useContext, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { TbChevronDown } from "react-icons/tb";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./dropdown-menu";
import type { SelectorLayoutProps } from "./selector";

interface ItemLabel {
  /** 同一选项在菜单中保持稳定的 React 标识。 */
  id: string;
  /** 原选项提供的图标、文案和计数。 */
  content: ReactNode;
}

/** 每条轨道独立登记选项内容，支持 Fragment、动态列表和组合组件。 */
const label_context = createContext<WeakMap<HTMLElement, ItemLabel> | null>(null);

/** 菜单复用展示内容，无需复制 DOM 或解析业务节点。 */
export function SelectorLabel({ children }: { /** 图标、文本和计数等非交互内容。 */ children: ReactNode }) {
  const labels = useContext(label_context);
  const ref = useRef<HTMLSpanElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const item = ref.current?.parentElement;
    if (item && labels) labels.set(item, { id, content: children });
  }, [labels, children, id]);
  return <span ref={ref} className="dc-selector-label">
    {Children.map(children, child => typeof child === "string" ? <span className="dc-selector-text">{child}</span> : child)}
  </span>;
}

interface TrackProps extends SelectorLayoutProps {
  /** 只有横向布局需要折叠。 */
  orientation: "horizontal" | "vertical";
  /** 轨道的外观和宿主布局类。 */
  class_name: string;
  /** Base UI 管理的单选组或标签列表。 */
  children: ReactNode;
}

const disabled_item = ':disabled, [data-disabled], [aria-disabled="true"]';
const selected_item = '[aria-checked="true"], [aria-selected="true"]';

/** 按原顺序保留可容纳的前缀；当前项即便在末尾也优先占用自己的宽度。 */
function folded_items(items: HTMLElement[], widths: number[], available: number) {
  const pinned = Math.max(0, items.findIndex(item => item.matches(selected_item)));
  let remaining = available - widths[pinned];
  return items.filter((_, index) => {
    if (index === pinned) return false;
    remaining -= widths[index];
    return remaining < 0;
  });
}

/**
 * 临时恢复选项自然宽度，批量读取后再写入折叠状态。
 * 保留整组首选宽度，防止折叠后容器收缩到剩余项，父级变宽时无法恢复。
 */
function layout_track(track: HTMLElement, options: Element) {
  const items = Array.from(options.querySelectorAll<HTMLElement>(":scope > .dc-selector-item"));
  if (!items.length) {
    track.style.removeProperty("--selector-natural-width");
    return [];
  }
  const style = getComputedStyle(track);
  const inset = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
  const available = parseFloat(style.width) - inset;
  track.setAttribute("data-measuring", "");
  const widths = items.map(item => parseFloat(getComputedStyle(item).width));
  const trigger = parseFloat(getComputedStyle(items[0]).height);
  track.removeAttribute("data-measuring");
  const total = widths.reduce((sum, width) => sum + width, 0);
  // computedStyle 的亚像素四舍五入不应触发刚好放得下的一整组折叠。
  const folded = items.length > 1 && total > available + 0.01
    ? folded_items(items, widths, available - trigger + 0.01)
    : [];
  const hidden = new Set(folded);
  if (folded.length) track.style.setProperty("--selector-natural-width", `${total + inset}px`);
  else track.style.removeProperty("--selector-natural-width");
  track.toggleAttribute("data-single", items.length - folded.length === 1);
  const focused = track.ownerDocument.activeElement;
  for (const item of items) item.toggleAttribute("data-folded", hidden.has(item));
  if (folded.some(item => item === focused) || (!folded.length && focused?.matches(".dc-selector-more") && track.contains(focused))) {
    items.find(item => item.matches(selected_item))?.focus({ preventScroll: true });
  }
  return folded;
}

/** 从原控件读取实际可访问名称和禁用状态，包括从外部 Field 继承的禁用。 */
function menu_entry(item: HTMLElement, label?: ItemLabel) {
  return {
    item, label,
    aria_label: item.getAttribute("aria-label") ?? undefined,
    disabled: item.matches(disabled_item),
    group_disabled: item.parentElement?.matches(disabled_item),
    menu_label: item.matches(":lang(zh)") ? "更多选项" : "More options",
  };
}

/** 观察容器、原始标签的尺寸与选择变化，内容更新时同步菜单快照。 */
export function SelectorTrack({ orientation, class_name, variant = "default", size = "default", full_width, children }: TrackProps) {
  const track_ref = useRef<HTMLDivElement>(null);
  const [labels] = useState(() => new WeakMap<HTMLElement, ItemLabel>());
  const [folded, set_folded] = useState<ReturnType<typeof menu_entry>[]>([]);
  useLayoutEffect(() => {
    const track = track_ref.current;
    const options = track?.firstElementChild;
    if (!track || !options) return;
    if (orientation === "vertical") {
      track.style.removeProperty("--selector-natural-width");
      track.removeAttribute("data-single");
      for (const item of options.querySelectorAll("[data-folded]")) item.removeAttribute("data-folded");
      set_folded([]);
      return;
    }
    const update = () => {
      const next = layout_track(track, options).map(item => menu_entry(item, labels.get(item)));
      set_folded(previous => previous.length === next.length && previous.every((entry, index) => {
        const current = next[index];
        return entry.item === current.item && entry.label === current.label && entry.disabled === current.disabled &&
          entry.aria_label === current.aria_label && entry.group_disabled === current.group_disabled;
      }) ? previous : next);
    };
    const resize = new ResizeObserver(update);
    const observe_items = () => {
      resize.disconnect();
      resize.observe(track);
      for (const label of options.querySelectorAll(".dc-selector-label")) resize.observe(label);
    };
    const changes = new MutationObserver(records => {
      if (records.some(record => record.type === "childList")) observe_items();
      update();
    });
    observe_items();
    changes.observe(options, {
      childList: true, subtree: true, characterData: true,
      attributeFilter: ["aria-selected", "aria-checked", "aria-disabled", "aria-label", "disabled", "class"],
    });
    update();
    return () => {
      changes.disconnect();
      resize.disconnect();
    };
  }, [orientation, labels, variant, size, full_width, class_name]);

  return <div ref={track_ref} className={class_name} data-orientation={orientation} data-size={size}
    data-variant={variant} data-full-width={full_width || undefined}>
    <label_context.Provider value={labels}>{children}</label_context.Provider>
    {orientation === "horizontal" && folded.length > 0 && <DropdownMenu>
      <DropdownMenuTrigger className="dc-selector-item dc-selector-more"
        disabled={folded[0].group_disabled} aria-label={folded[0].menu_label}>
        <TbChevronDown aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="bottom">
        {folded.map(({ item, label, disabled, aria_label }) => <DropdownMenuItem key={label?.id ?? item.id}
          aria-label={aria_label} disabled={disabled} onClick={() => item.click()}>
          <span className="dc-selector-label">{label?.content}</span>
        </DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>}
  </div>;
}
