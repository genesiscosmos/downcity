/** Card 展示单个对象。Panel 管理分区与滚动，主操作使用独立的原生按钮。 */
import { use_surface } from "./surface-provider";
import type * as React from "react";
import type { DowncityCardSize } from "../types/components";
import { cn } from "../lib/utils";
import { Panel, type PanelBodyProps } from "./panel";

/** 静态卡片无需交互属性；整卡操作需要独立的可访问名称。 */
export type CardProps = React.ComponentProps<"div"> & {
  /** 仅供卡片内部使用，外壳和主操作始终消费父级配色。 */
  "data-surface"?: string | null;
  /** 控制各分区留白，默认 16px，sm 为 12px。 */
  size?: DowncityCardSize;
  /** 使用主题边界线区分相邻表面。 */
  bordered?: boolean;
} & ({
  /** 点击卡片主体或从键盘激活时执行，独立控件不触发。 */
  on_click: () => void;
  /** 主按钮的可访问名称，描述点击卡片将执行的操作。 */
  action_label: string;
  /** 提供后将主操作标识为切换按钮，状态由调用方维护。 */
  selected?: boolean;
} | {
  /** 静态卡片没有主操作。 */
  on_click?: never;
  /** 静态卡片无需按钮名称。 */
  action_label?: never;
  /** 静态卡片不表示选择状态。 */
  selected?: never;
});

function Card({ className, size = "default", bordered, on_click, action_label, selected, children, "data-surface": surface, ...props }: CardProps) {
  return (
    <Panel
      density={size === "sm" ? "regular" : "comfortable"}
      data-slot="card"
      data-size={size}
      data-bordered={bordered || undefined}
      data-selected={selected}
      className={cn("group/card dc-card dc-surface-object", className)}
      {...props}
    >
      {on_click && (
        <button type="button" className="dc-card-trigger" aria-label={action_label}
          aria-pressed={selected} onClick={on_click} />
      )}
      <div className="dc-surface-content" data-surface={use_surface("Card", surface)}>{children}</div>
    </Panel>
  );
}

/** 独立的全宽媒体区，不消耗内容分区的留白。 */
function CardMedia({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-media" className={cn("dc-card-media", className)} {...props} />;
}

/** 头像或图标插槽，标题和说明保持在同一列。 */
function CardAvatar({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-avatar" className={cn("dc-card-avatar", className)} {...props} />;
}

function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <Panel.Header
      data-slot="card-header"
      className={cn(
        "group/card-header dc-card-header",
        className,
      )}
      {...props}
    />
  );
}

function CardTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-title"
      className={cn(
        "dc-card-title",
        className,
      )}
      {...props}
    />
  );
}

function CardDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-description"
      className={cn("dc-card-description", className)}
      {...props}
    />
  );
}

function CardAction({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-action"
      className={cn(
        "dc-card-action",
        className,
      )}
      {...props}
    />
  );
}

function CardContent({ className, ...props }: PanelBodyProps) {
  return (
    <Panel.Body
      data-slot="card-content"
      className={cn(
        "dc-card-content",
        className,
      )}
      {...props}
    />
  );
}

function CardFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <Panel.Footer
      data-slot="card-footer"
      className={cn(
        "dc-card-footer",
        className,
      )}
      {...props}
    />
  );
}

export {
  Card,
  CardAction,
  CardAvatar,
  CardMedia,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
};
