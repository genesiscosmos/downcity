"use client";

/** 可交互悬停详情卡：SDK 拥有 Portal、浮层表面和定位，业务只提供内容。 */
import { PreviewCard as Primitive } from "@base-ui/react/preview-card";
import { cn } from "../lib/utils";
import { use_theme_portal_container } from "./theme-container";

/** 详情卡开放和关闭由原语管理。 */
export function PreviewCard(props: Primitive.Root.Props) {
  return <Primitive.Root {...props} />;
}

/** 保留 render/ref 和 hover 延迟的详情入口。 */
export function PreviewCardTrigger(props: Primitive.Trigger.Props) {
  return <Primitive.Trigger data-slot="preview-card-trigger" {...props} />;
}

/** 详情浮层的定位和外观属性。 */
export interface PreviewCardContentProps extends Primitive.Popup.Props {
  /** 浮层方向，默认 right。 */
  side?: Primitive.Positioner.Props["side"];
  /** 锚点对齐方式，默认 start。 */
  align?: Primitive.Positioner.Props["align"];
  /** 与锚点的距离，默认 8px。 */
  side_offset?: number;
  /** 与窗口边缘保留的空间，默认 12px。 */
  collision_padding?: Primitive.Positioner.Props["collisionPadding"];
}

/** 有边框、无投影的详情表面，挂载到当前主题容器。 */
export function PreviewCardContent({ className, side = "right", align = "start", side_offset = 8, collision_padding = 12, ...props }: PreviewCardContentProps) {
  const theme_container = use_theme_portal_container();
  return <Primitive.Portal container={theme_container}>
    <Primitive.Positioner side={side} align={align} sideOffset={side_offset} collisionPadding={collision_padding} className="z-[60] outline-none">
      <Primitive.Popup data-slot="preview-card-content" data-surface="floating" className={(state) => cn("dc-popover dc-floating-motion w-80 max-w-[calc(100vw-1.5rem)]", typeof className === "function" ? className(state) : className)} {...props} />
    </Primitive.Positioner>
  </Primitive.Portal>;
}
