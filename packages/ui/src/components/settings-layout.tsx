/**
 * 设置页共享布局：容器、分区、分组与动作行统一描述内容层级和尺寸。
 * 控件值、保存状态和配置页导航由宿主组合；颜色与交互继承当前 Surface。
 */

import { useState } from "react";
import { TbChevronDown } from "react-icons/tb";
import { cn } from "../lib/utils";
import type {
  DowncitySettingsContainerProps,
  DowncitySettingSectionProps,
  DowncitySettingGroupProps,
  DowncitySettingItemProps,
  DowncitySettingActionRowProps,
  DowncitySettingActionItemProps,
  DowncitySettingsHeaderProps,
  DowncitySettingsMainContentProps,
} from "../types/settings-layout";

/** 设置内容的垂直节奏容器。 */
export function SettingsContainer({ children, class_name }: DowncitySettingsContainerProps) {
  return <div data-slot="settings-container" className={cn("flex flex-col gap-7", class_name)}>{children}</div>;
}

/** 带标题与说明的设置分区；内容表面由调用方明确选择。 */
export function SettingSection({ title, description, action, children, wrap_actions = false, variant = "plain", class_name }: DowncitySettingSectionProps) {
  return <section data-slot="setting-section" className={cn("flex min-w-0 flex-col gap-2", class_name)}>
    {title || description || action ? <header className={cn("flex min-w-0 items-start justify-between gap-3 px-2", wrap_actions && "flex-wrap")}>
      <div className="flex min-w-0 flex-col gap-0.5">
        {title ? <h2 className="dc-surface-muted text-xs font-normal">{title}</h2> : null}
        {description ? <div className="dc-surface-muted text-2xs leading-4">{description}</div> : null}
      </div>
      {action ? <div className={cn("flex shrink-0 items-center gap-2", wrap_actions && "max-w-full flex-wrap")}>{action}</div> : null}
    </header> : null}
    <div data-surface={variant === "inset" ? "inset" : undefined} className={cn("min-w-0", variant !== "plain" && "overflow-hidden rounded-surface px-3.5 py-3")}>{children}</div>
  </section>;
}

/** 设置组共用表面与分隔；标题折叠独立于右侧操作，避免嵌套按钮。 */
export function SettingGroup({ children, class_name, variant = "raised", label, count, action, collapsible = false, default_expanded = true }: DowncitySettingGroupProps) {
  const [expanded, set_expanded] = useState(default_expanded);
  const header_content = <>
    <span className="min-w-0 flex-1 truncate">{label}</span>
    {typeof count === "number" ? <span className="shrink-0 tabular-nums">{count}</span> : null}
    {collapsible ? <TbChevronDown className={cn("size-3.5 shrink-0 transition-transform", !expanded && "-rotate-90")} /> : null}
  </>;
  const header_class_name = "flex min-h-(--ui-control-height-40) min-w-0 flex-1 items-center gap-2 px-3.5 text-left text-xs text-muted-foreground";
  return <div data-slot="setting-group" data-surface={variant} className={cn("min-w-0 overflow-hidden rounded-surface", variant === "raised" && "dc-setting-group", variant === "inset" && !label && "divide-y divide-border-subtle", class_name)}>
    {label ? <div className="flex min-h-(--ui-control-height-40) items-center">
      {collapsible ? <button type="button" aria-expanded={expanded} onClick={() => set_expanded((current) => !current)} className={cn(header_class_name, "outline-none transition-colors hover:bg-interaction-hover hover:text-foreground focus-visible:bg-interaction-hover")}>{header_content}</button> : <div className={header_class_name}>{header_content}</div>}
      {action ? <div className="flex shrink-0 items-center gap-1 pr-2">{action}</div> : null}
    </div> : null}
    {!label ? children : !collapsible || expanded ? <div className={cn("divide-y divide-border-subtle", variant === "inset" && "border-t border-border-subtle")}>{children}</div> : null}
  </div>;
}

/** 标准设置行；详情通过尺寸和尾部布局复用，同一行保留独立控件操作。 */
export function SettingItem({ label, description, leading, children, size = "default", trailing_layout = "constrained", on_click, disabled, class_name }: DowncitySettingItemProps) {
  const activate = () => { if (!disabled) on_click?.(); };
  return <div data-slot="setting-item" role={on_click ? "button" : undefined} tabIndex={on_click && !disabled ? 0 : undefined} aria-disabled={on_click ? disabled : undefined}
    onClick={on_click ? activate : undefined}
    onKeyDown={(event) => {
      if (event.target === event.currentTarget && on_click && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); activate(); }
    }}
    className={cn("group/item flex min-w-0 items-center justify-between px-3.5 py-2.5 outline-none", size === "compact" ? "min-h-(--ui-control-height-48)" : "min-h-(--ui-control-height-56)", trailing_layout === "constrained" ? "gap-6" : "gap-3", on_click && "dc-surface-row cursor-pointer transition-colors focus-visible:bg-interaction-hover", disabled && "pointer-events-none opacity-50", class_name)}>
    {leading ? <span className="dc-surface-muted flex size-5 shrink-0 items-center justify-center [&_svg]:size-4">{leading}</span> : null}
    <div className="flex min-w-0 flex-1 flex-col gap-0.5"><div className="dc-surface-foreground text-base">{label}</div>{description ? <div className="dc-surface-muted text-xs leading-5">{description}</div> : null}</div>
    {children ? <div className={cn("flex shrink-0 items-center justify-end gap-2", trailing_layout === "constrained" ? "max-w-[55%]" : "min-w-0")} onClick={on_click ? (event) => event.stopPropagation() : undefined}>{children}</div> : null}
  </div>;
}

/**
 * 多操作设置行的统一交互表面。主体与菜单分别作为子按钮，底色只由本行持有；
 * 菜单打开后通过触发器状态维持目标高亮，不需要调用者同步额外开关。
 */
export function SettingActionRow({ children, class_name }: DowncitySettingActionRowProps) {
  return <div className={cn("dc-surface-row dc-surface-action-row flex min-h-(--ui-control-height-56) w-full items-center", class_name)}>{children}</div>;
}

/** 可进入子配置页的标准动作行。 */
export function SettingActionItem({ label, description, icon, trailing, active, on_select }: DowncitySettingActionItemProps) {
  return <button type="button" onClick={on_select} aria-pressed={active} data-active={active ? "true" : undefined} className="dc-surface-row flex min-h-(--ui-control-height-56) w-full items-center gap-3 px-3.5 py-2.5 text-left outline-none">{icon ? <span className="dc-surface-muted flex size-5 shrink-0 items-center justify-center [&_svg]:size-4">{icon}</span> : null}<span className="min-w-0 flex-1"><span className="dc-surface-foreground block truncate text-base">{label}</span>{description ? <span className="dc-surface-muted mt-0.5 block truncate text-xs">{description}</span> : null}</span>{trailing ? <span className="dc-surface-muted flex max-w-[45%] shrink-0 items-center gap-1.5 text-xs">{trailing}</span> : null}</button>;
}

/** 设置页标题；Settings、Agent 配置、Group 配置共用同一层级。 */
export function SettingsHeader({ title, description }: DowncitySettingsHeaderProps) {
  return <header><h1 className="dc-surface-foreground text-lg font-semibold">{title}</h1><p className="dc-surface-muted mt-1 text-xs">{description}</p></header>;
}

/**
 * 设置页正文的标准宽度与留白；仅提供布局并继承宿主页面表面。
 * 所有设置页使用相同顶距，切换配置页面时保持内容起点稳定。
 */
export function SettingsMainContent({ children }: DowncitySettingsMainContentProps) {
  return <div className="mx-auto w-full max-w-3xl px-8 pb-12 pt-10">{children}</div>;
}
