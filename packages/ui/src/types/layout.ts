/** Controlled shell contracts. Hosts own business state, geometry allocation and persistence. */
import type { CSSProperties, ReactNode, Ref } from "react";

/** Placement of application navigation. */
export type LayoutMode = "top" | "left" | "hidden";

/** Stable application shell slots and window-safe geometry. */
export interface LayoutProps {
  /** Navigation placement; changing it preserves every slot host. */
  mode: LayoutMode;
  /** Shared navigation above the workspace or beside the sidebar. */
  navigation?: ReactNode;
  /** Controlled sidebar, typically Layout.Panel containing Layout.Sidebar. */
  sidebar?: ReactNode;
  /** Main page tree, mounted in the same host across modes. */
  children: ReactNode;
  /** Right auxiliary panel inside the window insets. A direct Layout.Panel includes its left gap in its allocated width; the host owns content lifecycle. */
  baybar?: ReactNode;
  /** Overlay controls positioned by the host. */
  controls?: ReactNode;
  /** Width of the optional left navigation rail. */
  navigation_width?: CSSProperties["width"];
  /** Top navigation's inline start safe area; defaults to zero. */
  navigation_start_reserve?: string;
  /** Top navigation's inline end safe area; defaults to zero. */
  navigation_end_reserve?: string;
  /** Main minimum width allocated by host geometry, in CSS pixels. */
  main_min_width?: number;
  /** Density-aware window insets and collapsible BayBar gap; defaults to 0.3125rem. */
  workspace_padding?: string;
  /** Main surface corner radius; defaults to 0.75rem. */
  main_radius?: string;
  /** Shared header height; defaults to 2.5rem. */
  header_height?: string;
  /** Main header left safe area, including animated compensation. */
  header_left_reserve?: string;
  /** Main header right safe area, including animated compensation. */
  header_right_reserve?: string;
  /** Enable Electron dragging for headers and fallback drag area. */
  window_drag?: boolean;
  /** Outer row ref for the host's single geometry measurement. */
  ref?: Ref<HTMLDivElement>;
  /** Optional outer classes. */
  className?: string;
}

/** Page container or its non-scrolling content column. */
export interface LayoutMainProps {
  /** 在根节点选择应用命名的局部配色。 */
  "data-surface"?: string | null;
  /** Content regions own their scrolling. */
  children: ReactNode;
  /** Optional host layout classes. */
  className?: string;
}

/** Main header with parameterized safe areas. */
export interface LayoutHeaderProps {
  /** Page title; text receives the standard extra inline inset. */
  title?: ReactNode;
  /** Right-aligned actions outside the drag region. */
  right_actions?: ReactNode;
  /** Show a bottom divider; defaults to false. */
  bordered?: boolean;
  /** Override the shell's window-drag policy. */
  window_drag?: boolean;
  /** Override the shell's left safe area. */
  left_reserve?: string;
  /** Override the shell's right safe area. */
  right_reserve?: string;
}

/** Auxiliary panel structure without tab state or editor ownership. */
export interface LayoutBayBarProps extends LayoutMainProps {
  /** Optional complete header replacing the built-in tabs/actions row. */
  header?: ReactNode;
  /** Application-owned tab strip. */
  tabs?: ReactNode;
  /** Fixed actions outside tab-strip scrolling. */
  actions?: ReactNode;
  /** Stable actions element for application portals. */
  actions_ref?: Ref<HTMLDivElement>;
  /** Right control reserve; defaults to 2.25rem. */
  header_end_reserve?: string;
  /** Override the inherited window-drag policy. */
  window_drag?: boolean;
}

/** Resize handle contract; widths are physical CSS pixels. */
export interface LayoutResizeHandleProps {
  /** Panel edge: right grows rightward; left grows leftward. */
  side: "left" | "right";
  /** Current expanded panel width. */
  width: number;
  /** Smallest allowed width, supplied by host geometry. */
  min_width: number;
  /** Largest allowed width, supplied by host geometry. */
  max_width: number;
  /** Immediate frame-coalesced update. */
  on_width_change(width: number): void;
  /** Final mouse or keyboard width, suitable for persistence. */
  on_width_commit?(width: number): void;
  /** Changing this cancels a gesture without committing stale geometry. */
  resize_context?: string;
  /** Accessible control name. */
  label: string;
}

/** Clipping panel; the host owns visibility and width allocation. */
export interface LayoutPanelProps extends Omit<LayoutResizeHandleProps, "label"> {
  /** 在根节点选择应用命名的局部配色。 */
  "data-surface"?: string | null;
  /** Panel identity: left has a right-edge handle, right has a left-edge handle. */
  side: "left" | "right";
  /** Hide accessibility immediately and animate allocated width to zero. */
  collapsed: boolean;
  /** Animate visibility changes by default; false applies responsive viewport calibration immediately while retaining mounted content. */
  animate_visibility?: boolean;
  /** Accessible complementary-region name. */
  label?: string;
  /** Accessible resize-control name. */
  resize_label: string;
  /** Called once the collapsed panel is fully clipped. */
  on_collapse_complete?(): void;
  /** Stable content; the host decides whether to unmount after collapse. */
  children: ReactNode;
  /** Optional target for aria-controls on a host toggle. */
  id?: string;
  /** Publish animated pixel width to this variable on the closest shell row. */
  width_variable?: string;
}

/** Sidebar header/body/footer with an optional rail and stable header portal hosts. */
export interface LayoutSidebarProps {
  /** 在根节点选择应用命名的局部配色。 */
  "data-surface"?: string | null;
  /** Fixed header content or a portal mounted into header_content_ref. */
  header?: ReactNode;
  /** Main content, optionally independently scrollable. */
  children: ReactNode;
  /** Fixed footer below the body. */
  footer?: ReactNode;
  /** Navigation rail inside the panel, displayed in left mode. */
  navigation?: ReactNode;
  /** Rail width in left mode; defaults to 3rem, constrained to half the panel width. */
  navigation_width?: string;
  /** Header placement policy; defaults to top. */
  mode?: LayoutMode;
  /** Optional fixed header row height; defaults to content height in top mode and the shell header height otherwise. */
  header_height?: string;
  /** Window-level controls independent of the business header. */
  header_controls?: ReactNode;
  /** Flexible leading content in the action row, after header_inset and before trailing actions. Shrinks before the actions; applications should truncate labels. */
  header_start?: ReactNode;
  /** Fixed business actions or a portal mounted into header_actions_ref. */
  header_actions?: ReactNode;
  /** Stable element for application-owned header portals. */
  header_content_ref?: Ref<HTMLDivElement>;
  /** Stable element for application-owned action portals. */
  header_actions_ref?: Ref<HTMLDivElement>;
  /** Window controls' inline safe inset; defaults to zero. */
  header_inset?: string;
  /** Stable body element for application-owned focus and scroll restoration. */
  body_ref?: Ref<HTMLDivElement>;
  /** Whether the body owns vertical scrolling; defaults to true. */
  body_scroll?: boolean;
  /** Enable native window dragging on window header rows. */
  window_drag?: boolean;
  /** Optional outer classes. */
  className?: string;
}
