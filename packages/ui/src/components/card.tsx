/**
 * Downcity Card 组件组。
 *
 * 关键说明（中文）
 * - 零 padding 外壳；头部、正文和操作使用共享分区与对齐。
 * - 默认按内容展开；约束根高度并给正文启用 scroll 时仅正文滚动。
 * - 默认继承所在 Surface；需要独立表面时在现有根传 data-surface。
 * - 使用 `data-slot` 让宿主应用在不改结构的前提下继续扩展样式。
 */

import type * as React from "react";

import { cn } from "../lib/utils";
import { Panel, type PanelBodyProps } from "./panel";

function Card({
  className,
  size = "default",
  ...props
}: React.ComponentProps<"div"> & { /** 容器内容间距，sm 使用紧凑节奏。 */ size?: "default" | "sm" }) {
  return (
    <Panel
      density={size === "sm" ? "regular" : "comfortable"}
      data-slot="card"
      data-size={size}
      className={cn(
        "group/card dc-card",
        className,
      )}
      {...props}
    />
  );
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
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
};
