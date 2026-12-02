/** 数量标记的公开契约；普通数量与未读数量共用紧凑排版，由主题提供各自颜色。 */

import type { useRender } from "@base-ui/react/use-render";

/** 支持原生 span 属性与 Base UI render 组合能力的数量标记属性。 */
export type CountBadgeProps = useRender.ComponentProps<"span"> & {
  /** 是否表示未读数量；true 使用 count-unread-* 配对颜色，默认 false 使用普通中性计数颜色。 */
  unread?: boolean;
};
