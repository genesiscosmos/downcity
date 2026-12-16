/**
 * 窗口面板的展示外壳。尺寸与边界全部来自 Shell 的单次分配，不测量兄弟面板。
 * 窗口缩放和拖拽直接更新宽度；仅展开收起运行短动画。内容在收起时保持宽度，
 * 由外壳裁切，避免文本在每个动画帧重新排版。把手位于裁切层之外。
 */
import { use_surface } from "../surface-provider";
import { useLayoutEffect, useRef } from "react";
import { animate, motion, useMotionValue, useReducedMotion } from "framer-motion";
import type { LayoutPanelProps } from "../../types/layout";
import { PanelResizeHandle } from "./panel-resize-handle";
/** Only visibility changes animate; external resize is applied immediately. */
const panel_transition = { duration: 0.2, ease: [0.4, 0, 0.2, 1] as [number, number, number, number] };

/** 两侧面板始终处于普通布局流，宽度动画与调宽把手复用同一宿主原语。 */
export function ShellPanel({ "data-surface": surface, side, collapsed, animate_visibility = true, width, min_width, max_width, label, resize_label,
  on_collapse_complete, children, on_width_change, on_width_commit, resize_context, id, width_variable }: LayoutPanelProps) {
  const target_width = collapsed ? 0 : width;
  const last_content_width = useRef(width);
  if (!collapsed) last_content_width.current = width;
  const previous_collapsed = useRef(collapsed);
  // 动画截止时间跨 resize 帧保留，展开期间目标宽度变化也只使用剩余时长。
  const transition_deadline = useRef(0);
  const animated_width = useMotionValue(target_width);
  const panel_ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const row = panel_ref.current?.closest<HTMLElement>("[data-shell-row]");
    if (!row || !width_variable) return;
    const property = width_variable;
    const publish = (value: number) => row.style.setProperty(property, `${value}px`);
    publish(animated_width.get());
    const unsubscribe = animated_width.on("change", publish);
    return () => { unsubscribe(); row.style.removeProperty(property); };
  }, [animated_width, width_variable]);
  const reduce_motion = useReducedMotion();
  const complete_ref = useRef(on_collapse_complete);
  complete_ref.current = on_collapse_complete;

  useLayoutEffect(() => {
    const changed = previous_collapsed.current !== collapsed;
    previous_collapsed.current = collapsed;
    const now = performance.now();
    if (changed) transition_deadline.current = now + panel_transition.duration * 1000;
    const remaining = Math.max(0, transition_deadline.current - now);
    animated_width.stop();
    const complete = () => {
      if (collapsed) complete_ref.current?.();
    };
    if (remaining > 0 && !reduce_motion && animate_visibility) {
      const animation = animate(animated_width, target_width, {
        ...panel_transition,
        duration: remaining / 1000,
        onComplete: () => { transition_deadline.current = 0; complete(); },
      });
      return () => animation.stop();
    }
    transition_deadline.current = 0;
    animated_width.set(target_width);
    complete();
  }, [animated_width, collapsed, reduce_motion, target_width, animate_visibility]);

  return <div className="ui-shell-panel-host">
    <motion.aside ref={panel_ref} id={id} style={{ width: animated_width }}
      aria-label={label} aria-hidden={collapsed} data-shell-panel={side}
      data-surface={use_surface(side === "left" ? "Sidebar" : "BayBar", surface)}
      className="ui-shell-panel">
      <div inert={collapsed} aria-hidden={collapsed} className="ui-shell-panel-content" style={{ width: last_content_width.current }}>{children}</div>
    </motion.aside>
    {!collapsed ? <PanelResizeHandle side={side === "left" ? "right" : "left"} label={resize_label}
      width={width} min_width={Math.min(min_width, max_width)} max_width={max_width}
      on_width_change={on_width_change} on_width_commit={on_width_commit} resize_context={resize_context} /> : null}
  </div>;
}
