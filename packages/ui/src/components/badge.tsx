/**
 * Downcity Badge 基础组件。
 *
 * 关键说明（中文）
 * - 用于状态、分类、标签等轻量信息承载。
 * - tone 与 emphasis 声明颜色含义和强调程度，dc-tag 从集中主题 CSS 消费 tag-* 变量。
 * - 尺寸、字重和文字省略统一在 SDK 内定义，宿主仅负责标签组布局。
 * - 高度由行高和上下留白自然撑开；仅正文标签负责横向省略，避免压缩和裁切字形。
 */

import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cva } from "class-variance-authority";
import { Children } from "react";
import type { BadgeCountProps, BadgeProps } from "../types/badge";

import { cn } from "../lib/utils";

const badge_variants = cva(
  "dc-tag group/badge inline-flex h-auto w-fit min-w-0 max-w-full shrink-0 items-center justify-center gap-1 rounded-full border-0 font-normal whitespace-nowrap align-middle transition-colors dc-tag-focus [&>svg]:pointer-events-none [&>svg]:size-(--ui-icon-size-12) [&>svg]:shrink-0",
  {
    variants: {
      size: {
        sm: "min-h-(--ui-badge-height-20) px-2 py-0.5 text-[11px] leading-4",
        default: "min-h-(--ui-badge-height-24) px-2.5 py-0.5 text-xs leading-5",
      },
    },
    defaultVariants: {
      size: "default",
    },
  },
);

function badge({
  className,
  tone = "neutral",
  emphasis = "default",
  size = "default",
  children,
  title,
  render,
  ...props
}: BadgeProps) {
  // 原生文字有独立行盒，只在宽度不足时省略；图标及调用方自定义节点保留组合结构。
  const content = Children.map(children, (child) => typeof child === "string" || typeof child === "number"
    ? <span data-slot="badge-label" className="min-w-0 truncate leading-[inherit]">{child}</span>
    : child);
  const full_text = Children.toArray(children)
    .filter((child) => typeof child === "string" || typeof child === "number")
    .join("") || undefined;
  return useRender({
    defaultTagName: "span",
    props: mergeProps<"span">(
      {
        className: cn(badge_variants({ size }), className),
        children: content,
        title: title ?? full_text,
      },
      props,
    ),
    render,
    state: {
      slot: "badge",
      tone,
      emphasis,
      size,
    },
  });
}

/** Keeps numeric markers compact while retaining the Surface's count and unread colors. */
function badge_count({ className, unread = false, render, ...props }: BadgeCountProps) {
  return useRender({
    defaultTagName: "span",
    props: mergeProps<"span">(
      {
        className: cn("dc-count inline-flex min-h-(--ui-count-badge-size) min-w-(--ui-count-badge-size) shrink-0 items-center justify-center rounded-full px-1 text-[10px] leading-4 tabular-nums whitespace-nowrap align-middle", className),
      },
      props,
    ),
    render,
    state: { slot: "count-badge", unread },
    // CSS 使用显式 true 值；保留 render state 中的原生布尔语义。
    stateAttributesMapping: {
      unread: (value) => value ? { "data-unread": "true" } : null,
    },
  });
}

export const Badge = Object.assign(badge, { Count: badge_count });
export { badge_variants };
