/** 贴边三栏工作台。左右栏只声明业务内容，拖动、折叠和主区共用同一行测量。 */
import { createContext, useContext, type ComponentProps } from "react";
import { cn } from "../../lib/utils";
import { ShellLayout } from "./shell-layout";
import { ShellPanel } from "./shell-panel";
import type { use_shell_layout } from "./use-shell-layout";

type ShellState = ReturnType<typeof use_shell_layout>;
const shell_context = createContext<ShellState | null>(null);

/** 宿主可覆盖窗口控件留白；普通网页只需提供内容和左右面板。 */
export function WorkspaceShell({ layout, className, ...slots }: Pick<ComponentProps<typeof ShellLayout>,
  "sidebar" | "baybar" | "children" | "controls" | "window_drag" | "header_left_reserve" | "header_right_reserve" | "className"> & {
  /** 绑定当前窗口的唯一 use_shell_layout 结果。 */
  layout: ShellState;
}) {
  return <shell_context.Provider value={layout}>
    <ShellLayout className={cn("ui-workspace-shell", className)} ref={layout.row_ref} mode="hidden" workspace_padding="0px" main_radius="0px"
      header_height="2.5rem" {...slots} />
  </shell_context.Provider>;
}

/** 分配后的宽度已经扣除另一侧和正文下限，面板不能自行改写约束。 */
export function WorkspacePanel(props: Pick<ComponentProps<typeof ShellPanel>,
  "side" | "id" | "label" | "resize_label" | "on_collapse_complete" | "children">) {
  const layout = useContext(shell_context);
  if (!layout) throw new Error("Layout.ShellPanel requires Layout.Shell");
  const left = props.side === "left";
  return <ShellPanel {...props} collapsed={left ? layout.sidebar_collapsed : layout.baybar_collapsed}
    width={left ? layout.sidebar_width : layout.baybar_width}
    min_width={left ? layout.sidebar_min : layout.baybar_min}
    max_width={left ? layout.sidebar_max : layout.baybar_max}
    resize_context={`${layout.scale}:${layout.row_width}`}
    on_width_change={width => layout.set_panel_width(props.side, width)}
    on_width_commit={width => layout.set_panel_width(props.side, width, true)} />;
}
