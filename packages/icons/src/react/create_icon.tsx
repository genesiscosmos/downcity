/** React 只投影纯几何，不附加按钮、布局节点或全局状态。 */
import { forwardRef } from "react";
import { icon_tokens } from "../core/design_tokens";
import type { IconDefinition } from "../types/definition";
import type { FolderIconProps, IconProps, LoaderIconProps } from "../types/react";
import { evaluate_icon } from "../core/evaluate";
import { resolve_paint } from "../core/paint";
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
      duration: motion_spec.duration,
      motion,
      active, play_key, base_progress: state === "open" ? 1 : 0,
      running: !!definition.continuous && running,
    });
    const nodes = evaluate_icon(definition, progress, variant, motion_spec);
    // 不使用 defs，因此不需要随机 ID，也没有多实例水合命名冲突。
    return <svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke={variant === "outline" ? "currentColor" : resolve_paint("edge")} strokeWidth={icon_tokens.stroke.boundary} strokeLinecap="round" strokeLinejoin="round" {...svg_props}
      ref={ref} focusable="false" tabIndex={undefined} role={title ? "img" : svg_props.role} aria-hidden={title ? undefined : (svg_props["aria-label"] || svg_props["aria-labelledby"] ? undefined : true)} aria-label={title || svg_props["aria-label"]}>
      {title ? <title>{title}</title> : null}
      {nodes.map((node) => <path key={node.key} d={node.d} fill={resolve_paint(node.fill)} opacity={node.opacity} stroke={node.no_stroke ? "none" : resolve_paint(node.stroke)} strokeWidth={node.stroke_width} />)}
    </svg>;
  });
  Component.displayName = `${definition.id}Icon`;
  return Component;
}
