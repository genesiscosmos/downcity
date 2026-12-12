/** Badge 的公开展示契约；语义 tone、强调程度与排版尺寸分别声明，颜色由集中主题决定。 */

import type { useRender } from "@base-ui/react/use-render";

/** 支持原生 span 属性与 Base UI render 组合能力的标签属性。 */
export type BadgeProps = useRender.ComponentProps<"span"> & {
  /** 标签所表达的含义；neutral 用于普通分类，brand 用于品牌强调，info/success/warning/danger 分别表示信息、成功、警告和危险。默认 neutral。 */
  tone?: "neutral" | "brand" | "info" | "success" | "warning" | "danger";
  /** 同一语义的视觉强调程度；subtle 为轻填充，default 为默认填充，strong 为加强填充，solid 为实心，outline 为轮廓。默认 default。 */
  emphasis?: "subtle" | "default" | "strong" | "solid" | "outline";
  /** 统一的排版尺寸；sm 最小高度 20px、文字行高 16px，default 最小高度 24px、文字行高 20px。 */
  size?: "sm" | "default";
};

/** Compact numeric marker with native span props and render composition. */
export type BadgeCountProps = useRender.ComponentProps<"span"> & {
  /** Uses the unread count colors when true. Defaults to false. */
  unread?: boolean;
};
