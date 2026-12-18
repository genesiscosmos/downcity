/**
 * Mermaid 图表控件的共享样式。
 *
 * 正文工具条和全屏右上角操作共用透明按钮。全屏控件共用图标尺寸，
 * 缩放组额外提供独立底色与较大的点击区域。
 */

import { cn } from "../../../lib/utils";

/** 控件尺寸、图标与焦点反馈由同目录 mermaid.css 提供，不依赖宿主扫描工具类。 */
export const mermaid_action_button_class_name = "markdown-mermaid-action";

/** 全屏按钮沿用基础反馈，使用全屏图标尺寸。 */
export const mermaid_overlay_button_class_name = cn(mermaid_action_button_class_name, "markdown-mermaid-overlay-action");
