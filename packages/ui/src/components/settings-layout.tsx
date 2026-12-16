/**
 * 设置页共享布局：容器、分区与页头统一描述内容层级和尺寸。
 * 控件值、保存状态和配置页导航由宿主组合；颜色与交互继承当前 Surface。
 */

import { use_surface } from "./surface-provider";
import { cn } from "../lib/utils";
import type {
  DowncitySettingsContainerProps,
  DowncitySettingSectionProps,
  DowncitySettingsHeaderProps,
  DowncitySettingsMainContentProps,
} from "../types/settings-layout";

/** 设置内容的垂直节奏容器。 */
export function SettingsContainer({ children, class_name }: DowncitySettingsContainerProps) {
  return <div data-slot="settings-container" className={cn("flex flex-col gap-7", class_name)}>{children}</div>;
}

/** 带标题与说明的设置分区；内容表面由调用方明确选择。 */
export function SettingSection({ title, description, action, children, wrap_actions = false, variant = "plain", "data-surface": surface, class_name }: DowncitySettingSectionProps) {
  return <section data-slot="setting-section" className={cn("flex min-w-0 flex-col gap-2", class_name)}>
    {title || description || action ? <header className={cn("flex min-w-0 justify-between gap-3 px-2", description ? "items-start" : "items-center", wrap_actions && "flex-wrap")}>
      <div className="flex min-w-0 flex-col gap-0.5">
        {title ? <h2 className="dc-surface-muted text-xs font-normal">{title}</h2> : null}
        {description ? <div className="dc-surface-muted text-2xs leading-4">{description}</div> : null}
      </div>
      {action ? <div className={cn("flex shrink-0 items-center gap-2", wrap_actions && "max-w-full flex-wrap")}>{action}</div> : null}
    </header> : null}
    <div className={cn("min-w-0", variant === "inset" && "dc-surface-object", variant !== "plain" && "overflow-hidden rounded-surface px-3.5 py-3")}>
      <div className="dc-surface-content" data-surface={use_surface("SettingSection", surface)}>{children}</div>
    </div>
  </section>;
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
