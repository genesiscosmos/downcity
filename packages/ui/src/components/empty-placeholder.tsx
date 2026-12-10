/**
 * UI SDK 统一空状态：居中的线性图标、状态文字、可选说明与操作。
 *
 * 默认尺寸用于完整面板，填满父级分配的空间；compact 用于侧栏分组、
 * 弹出列表和嵌入内容，以较小留白保持列表密度。业务层负责判定空状态，
 * 并传入语义图标与本地化文案；未指定图标时显示通用收件箱图标。
 * 图标仅作装饰，由可见文字表达状态，避免读屏重复播报。
 */
import type { ReactNode } from "react";
import { TbInbox } from "react-icons/tb";
import { cn } from "../lib/utils";

/** 统一空状态的展示属性。 */
export interface EmptyPlaceholderProps {
  /** 描述当前空状态的简短文字；应说明状态，不重复操作按钮的文案。 */
  readonly title: ReactNode;
  /** 可选的补充说明，例如如何添加内容或调整筛选条件。 */
  readonly description?: ReactNode;
  /** 装饰性语义图标；默认使用收件箱，SVG 尺寸由组件统一控制。 */
  readonly icon?: ReactNode;
  /** 可选操作入口，由调用方传入按钮并负责其交互。 */
  readonly action?: ReactNode;
  /** default 填充完整面板；compact 用于列表内和窄小容器。 */
  readonly size?: "default" | "compact";
  /** 宿主布局所需的附加样式，例如网格跨列或最小高度。 */
  readonly class_name?: string;
}

/** 在分配的空间内水平、垂直居中展示空状态。 */
export function EmptyPlaceholder({ title, description, icon = <TbInbox />, action, size = "default", class_name }: EmptyPlaceholderProps) {
  const compact = size === "compact";
  return <div className={cn(
    "flex w-full flex-col items-center justify-center gap-2 text-center",
    compact ? "min-h-24 px-3 py-4" : "h-full min-h-64 flex-1 px-6 py-10",
    class_name,
  )}>
    <span aria-hidden="true" className={cn(
      "dc-surface-subtle flex shrink-0 items-center justify-center [&_svg]:size-full",
      compact ? "size-(--ui-avatar-size-24)" : "size-(--ui-media-size-32)",
    )}>{icon}</span>
    <div className={cn("dc-empty-description max-w-md text-pretty leading-5", compact ? "text-xs" : "text-base")}>{title}</div>
    {description ? <div className="dc-surface-subtle max-w-md text-pretty text-xs leading-5">{description}</div> : null}
    {action ? <div className="mt-1 flex flex-wrap items-center justify-center gap-2">{action}</div> : null}
  </div>;
}
