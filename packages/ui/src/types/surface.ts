/** 这里只约束组件入口，不限制应用给 Surface 取的名字。null 让组件继承 DOM 宿主。 */
import type { ReactNode } from "react";

export interface SurfaceDefaults {
  /** Layout.Sidebar、左侧 Layout.Panel 和导航栏。 */ Sidebar?: string | null;
  /** Layout.BayBar 和右侧 Layout.Panel。 */ BayBar?: string | null;
  /** Layout.Main 和应用的主画布。 */ MainView?: string | null;
  /** List.Panel 内部的行与控件，包括 PowerControls.ListSection。 */ ListPanel?: string | null;
  /** Card 内容，不改变外壳或主操作。 */ Card?: string | null;
  /** Accordion 内容，不改变外壳。 */ Accordion?: string | null;
  /** SettingSection 的正文。 */ SettingSection?: string | null;
  /** 内嵌状态正文与模型信息等独立详情区。 */ Detail?: string | null;
  /** Popover 和悬停预览浮层。 */ Popover?: string | null;
  /** 菜单以及复用 Menu.Surface 的弹层。 */ Menu?: string | null;
  /** Dialog、AlertDialog 和 Sheet 的弹层。 */ Dialog?: string | null;
}

/** 只设置这棵组件树的默认名称，不创建新的 DOM 或主题根。 */
export interface SurfaceProviderProps {
  /** 只需提供要改变的项，其他项保留外层设置。 */ surfaces: Readonly<SurfaceDefaults>;
  /** 共享这些默认值的组件。 */ children: ReactNode;
}
