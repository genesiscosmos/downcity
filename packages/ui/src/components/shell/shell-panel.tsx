/**
 * 窗口面板的展示外壳。尺寸与边界全部来自 Shell 的单次分配，不测量兄弟面板。
 * 窗口缩放和拖拽直接更新宽度；仅展开收起运行短动画。内容在收起时保持宽度，
 * 由外壳裁切，避免文本在每个动画帧重新排版。把手位于裁切层之外。
 */
import { use_surface } from "../surface-provider";
import { useLayoutEffect, useRef } from "react";
import type { LayoutPanelProps } from "../../types/layout";
import { PanelResizeHandle } from "./panel-resize-handle";

/** 两侧面板始终处于普通布局流，宽度动画与调宽把手复用同一宿主原语。 */
export function ShellPanel({ "data-surface": surface, side, collapsed, animate_visibility = true, width, min_width, max_width, label, resize_label,
  on_collapse_complete, children, on_width_change, on_width_commit, resize_context, id }: LayoutPanelProps) {
  const panel_ref = useRef<HTMLElement>(null);
  const previous = useRef({ collapsed, width, resize_context });
  const content_width = collapsed ? previous.current.width : width;
  const calibrating = !animate_visibility || previous.current.resize_context !== resize_context;
  const resizing = !collapsed && !previous.current.collapsed && previous.current.width !== width;
  const complete_ref = useRef(on_collapse_complete);
  useLayoutEffect(() => {
    previous.current = { collapsed, width: content_width, resize_context };
    complete_ref.current = on_collapse_complete;
  });

  // 只等待本次外壳的宽度过渡。反向展开先清理订阅；减少动态效果、无位移或
  // 途中改为立即校准时也能结束收起，不依赖固定时长或子元素冒泡事件。
  useLayoutEffect(() => {
    if (!collapsed || !complete_ref.current) return;
    const transition = panel_ref.current?.getAnimations().find(animation =>
      "transitionProperty" in animation && animation.transitionProperty === "width");
    if (!transition) {
      complete_ref.current();
      return;
    }
    let current = true;
    const finish = () => { if (current) complete_ref.current?.(); };
    void transition.finished.then(finish, finish);
    return () => { current = false; };
  }, [collapsed]);

  return <div className="ui-shell-panel-host">
    <aside ref={panel_ref} id={id} style={{ width: collapsed ? 0 : width }}
      data-calibrating={calibrating || undefined} data-resizing={resizing || undefined}
      aria-label={label} aria-hidden={collapsed} data-shell-panel={side}
      data-surface={use_surface(side === "left" ? "Sidebar" : "BayBar", surface)}
      className="ui-shell-panel">
      <div inert={collapsed} aria-hidden={collapsed} className="ui-shell-panel-content" style={{ width: content_width }}>{children}</div>
    </aside>
    {!collapsed ? <PanelResizeHandle side={side === "left" ? "right" : "left"} label={resize_label}
      width={width} min_width={Math.min(min_width, max_width)} max_width={max_width}
      on_width_change={on_width_change} on_width_commit={on_width_commit} resize_context={resize_context} /> : null}
  </div>;
}
