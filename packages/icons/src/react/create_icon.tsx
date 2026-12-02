/** React 只投影纯几何，不附加按钮、布局节点或全局状态。 */
import { forwardRef, useId } from "react";
import { icon_tokens } from "../core/design_tokens";
import type { IconDefinition } from "../types/definition";
import type { FolderIconProps, IconProps, LoaderIconProps } from "../types/react";
import { evaluate_icon } from "../core/evaluate";
import { surface_paint, surface_fill, surface_defs, react_prefix } from "../core/surface_resources";
import { default_motion, validate_motion } from "../core/motion";
import { use_icon_motion } from "./use_icon_motion";

/** 工厂只在包内部使用；逐图标入口限制具体支持的 props。 */
export function create_icon<Props extends IconProps>(definition: IconDefinition) {
  const Component = forwardRef<SVGSVGElement, Props>((input, ref) => {
    const { title, motion = "off", motion_spec = definition.motion ?? default_motion, active, play_key, ...remaining } = input as FolderIconProps & LoaderIconProps;
    const { variant = "outline", state = "rest", running = false, ...svg_props } = remaining;
    if (state !== "rest" && !(definition.id === "folder" && state === "open")) throw new TypeError("不支持的图标状态");
    validate_motion(motion_spec);
    const progress = use_icon_motion({
      duration: motion_spec.duration, cycle: definition.motion_cycle,
      motion: definition.motion_enabled === false ? "off" : motion,
      active, play_key, base_progress: state === "open" ? 1 : 0,
      running: !!definition.continuous && running,
    });
    const nodes = evaluate_icon(definition, progress, variant, motion_spec);
    // useId保证SSR/水合稳定，多实例安全；编码而非删除标点，避免不同ID归一后碰撞。
    const prefix = react_prefix(useId());
    const resources = nodes.some((node) => node.surface || node.shadow);
    return <svg width="1em" height="1em" viewBox={definition.view_box?.join(" ") ?? "0 0 24 24"} fill="none" stroke={variant === "outline" ? "currentColor" : surface_paint("edge", definition.materials)} strokeWidth={icon_tokens.stroke.boundary} strokeLinecap="round" strokeLinejoin="round" {...svg_props}
      ref={ref} focusable="false" tabIndex={undefined} role={title ? "img" : svg_props.role} aria-hidden={title ? undefined : (svg_props["aria-label"] || svg_props["aria-labelledby"] ? undefined : true)} aria-label={title || svg_props["aria-label"]}>
      {title ? <title>{title}</title> : null}
      {resources ? <defs dangerouslySetInnerHTML={{ __html: surface_defs(prefix, definition.materials) }} /> : null}
      {nodes.map((node) => <path key={node.key} d={node.d} fill={surface_fill(node, prefix, definition.materials)} filter={node.shadow ? `url(#${prefix}-contact)` : undefined} opacity={node.opacity} stroke={node.no_stroke ? "none" : surface_paint(node.stroke, definition.materials)} strokeWidth={node.stroke_width} />)}
    </svg>;
  });
  Component.displayName = `${definition.id}Icon`;
  return Component;
}
