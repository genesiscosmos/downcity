/**
 * 紧凑数量标记；dc-count 与 data-unread 由集中主题映射到 count-* 颜色变量。
 * 保留原生 span 属性和 Base UI render 组合能力；业务决定完整数量及无障碍描述。
 */

import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cn } from "../lib/utils";
import type { CountBadgeProps } from "../types/count-badge";

function CountBadge({ className, unread = false, render, ...props }: CountBadgeProps) {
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

export { CountBadge };
