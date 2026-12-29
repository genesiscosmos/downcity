/** 应用布局统一入口。直接组合已有区域，保留根节点 ref、面板生命周期和窗口安全区上下文。 */
import { SidebarLayout } from "./sidebar";
import { BayBarLayout } from "./shell/baybar-layout";
import { MainView, MainViewBody, MainViewHeader } from "./shell/main-view";
import { PanelResizeHandle } from "./shell/panel-resize-handle";
import { WorkspaceShell, WorkspacePanel } from "./shell/workspace-shell";
import { ShellLayout } from "./shell/shell-layout";
import { ShellPanel } from "./shell/shell-panel";

/** Layout 可挂载整个应用；各区域也可单独用于嵌入式页面和自定义窗口。 */
export const Layout = Object.assign(ShellLayout, {
  Shell: WorkspaceShell,
  ShellPanel: WorkspacePanel,
  Panel: ShellPanel,
  Sidebar: SidebarLayout,
  Main: MainView,
  Header: MainViewHeader,
  Body: MainViewBody,
  BayBar: BayBarLayout,
  ResizeHandle: PanelResizeHandle,
});
