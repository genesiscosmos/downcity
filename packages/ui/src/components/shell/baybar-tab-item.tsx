/**
 * BayBar 的单个标签：常驻图标、右侧动态浮现 Action 位、共享右键菜单和键盘入口。
 * 右键目标独立于当前内容；菜单开关只影响标签的交互层次。
 * 几何使用 rem 对应的共享工具类，随 UI 密度缩放。
 */
import { useRef, useState, type ReactNode, type CSSProperties, type KeyboardEvent } from "react";
import { TbBrowser, TbX } from "react-icons/tb";
import { Button } from "../button";
import { Menu } from "../menu";
import { cn } from "../../lib/utils";


/** 标签项的展示与操作边界；批量目标由标签条读取最新 store 后固定。 */
export interface BayBarTabItemProps {
  /** 完整标签描述，标题同时用于截断提示与辅助名称。 */
  tab: {
    /** 在当前标签条内唯一的资源标识。 */
    id: string;
    /** 可见标题，同时作为辅助名称。 */
    label: string;
    /** 常驻的资源图标，省略时使用默认页面图标。 */
    icon?: ReactNode;
  };
  /** 宿主提供各个关闭范围的本地化菜单文案。 */
  labels: Record<"current" | "others" | "right" | "all", string>;
  /** 是否是当前展示的内容；右键操作不会改变此值。 */
  active: boolean;
  /** 是否存在除本项以外的标签。 */
  has_others: boolean;
  /** 是否存在本项右侧的标签。 */
  has_right: boolean;
  /** 激活此标签内容。 */
  activate(): void;
  /** 请求关闭本项或按菜单范围关闭；由 store 顺序经过关闭保护。 */
  close(scope: "current" | "others" | "right" | "all"): void;
  /** 处理标签条的方向键、Home、End 与 Delete。 */
  on_key_down(event: KeyboardEvent<HTMLDivElement>): void;
  /** 菜单退出时读取仍存在的目标，或实际接替标签、面板开关。 */
  focus_target(): HTMLElement | null;
}

/** 禁止 Electron 把标签、关闭入口或菜单操作当作窗口拖拽。 */
const no_drag_style = { WebkitAppRegion: "no-drag" } as CSSProperties;

/** 关闭按钮仅在悬停或键盘聚焦时参与标题区布局，标签本身的宽度保持稳定。 */
export function BayBarTabItem({ labels, tab, active, has_others, has_right, activate, close, on_key_down, focus_target }: BayBarTabItemProps) {
  const [menu_open, set_menu_open] = useState(false);
  const keyboard_menu = useRef(false);
  const close_label = labels.current;

  const handle_key_down = (event: KeyboardEvent<HTMLDivElement>) => {
    // 关闭按钮的事件不可冒泡成标签激活或导航。
    if (event.target !== event.currentTarget) return;
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault();
      keyboard_menu.current = true;
      const bounds = event.currentTarget.getBoundingClientRect();
      // Base UI ContextMenu.Trigger 只处理 contextmenu / 长按；沿用其定位与打开路径。
      event.currentTarget.dispatchEvent(new MouseEvent("contextmenu", {
        bubbles: true, cancelable: true, clientX: bounds.left, clientY: bounds.bottom,
      }));
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      activate();
      return;
    }
    on_key_down(event);
  };

  return <Menu.Context open={menu_open} onOpenChange={(next_open) => {
    set_menu_open(next_open);
    if (!next_open) keyboard_menu.current = false;
  }}>
    <Menu.Context.Trigger
      role="tab"
      aria-selected={active}
      aria-label={tab.label}
      title={tab.label}
      tabIndex={active ? 0 : -1}
      data-baybar-tab={tab.id}
      style={no_drag_style}
      onClick={(event) => { if (event.button === 0 && !event.ctrlKey && !menu_open) activate(); }}
      onKeyDown={handle_key_down}
      className={cn(
        "group/tab dc-surface-row inline-flex h-7 min-w-0 max-w-44 shrink-0 cursor-default select-none items-center gap-0.5 dc-rounded rounded-(--ui-radius-action) pl-0.5 pr-2.5 outline-none dc-selection-feedback",
        // 当前页比普通选中行高一档，右键打开的非当前页仍使用原来的层次。
        active && "[--_row-selected-background:var(--selected-fill-hover)] [--_row-selected-hover-background:var(--selected-fill-pressed)] [--_row-selected-pressed-background:var(--selected-fill-pressed)]",
        active || menu_open ? "text-foreground" : "text-muted-foreground hover:text-foreground",
      )}
    >
      <span aria-hidden className="flex size-6 shrink-0 items-center justify-center [&>svg]:size-3.5 [&>img]:size-3.5">
        {tab.icon ?? <TbBrowser />}
      </span>
      {/* 用选中字重的标题确定自然宽度，动态浮现 Action 位只在这个宽度内分配空间。 */}
      <span className="relative min-w-4 text-xs leading-4">
        <span aria-hidden className="invisible block truncate font-medium">{tab.label}</span>
        <span className="absolute inset-0 flex items-center">
          <span className={cn("min-w-0 flex-1 truncate", active ? "font-medium" : "font-normal")}>{tab.label}</span>
          <Button
            variant="ghost"
            size="icon"
            style={no_drag_style}
            tabIndex={-1}
            title={close_label}
            aria-label={`${close_label}：${tab.label}`}
            onClick={(event) => { event.stopPropagation(); close("current"); }}
            className={cn(
              "-mr-2 hidden shrink-0 text-muted-foreground hover:text-foreground group-hover/tab:inline-flex group-focus-visible/tab:inline-flex",
              // 24px 热区内缩 3px 绘制 18px 底色。裁切会扣除内边距，补回后可见圆角为 4px。
              "bg-clip-content p-0.75 rounded-[calc(var(--ui-radius-chip)+0.1875rem)] [&_svg]:size-3",
              // 关闭按钮使用当前区域的实心操作反馈，避免宿主自行混色。
              "[--button-ghost-hover-background:var(--fill-hover)] [--button-ghost-pressed-background:var(--fill-pressed)]",
            )}
          ><TbX aria-hidden /></Button>
        </span>
      </span>
    </Menu.Context.Trigger>
    <Menu.Context.Content
      style={no_drag_style}
      data-baybar-tab-menu="true"
      finalFocus={() => {
        // 异步关闭保护可能已打开确认对话框，菜单退出不应把焦点拉回标签。
        const focused = document.activeElement;
        if (focused instanceof Element && focused.closest('[role="dialog"], [role="alertdialog"]')) return false;
        return focus_target();
      }}
      onFocus={(event) => {
        // 合成 contextmenu 的键盘入口明确聚焦首项，再由共享菜单处理方向键。
        if (!keyboard_menu.current) return;
        keyboard_menu.current = false;
        event.currentTarget.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
      }}
    >
      <Menu.Item onClick={() => close("current")}>{close_label}</Menu.Item>
      <Menu.Item disabled={!has_others} onClick={() => close("others")}>{labels.others}</Menu.Item>
      <Menu.Item disabled={!has_right} onClick={() => close("right")}>{labels.right}</Menu.Item>
      <Menu.Item onClick={() => close("all")}>{labels.all}</Menu.Item>
    </Menu.Context.Content>
  </Menu.Context>;
}
