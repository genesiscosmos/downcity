/**
 * 消息与文件选区共用的胶囊引用按钮。
 * 沿用 PillSwitcher 的尺寸与圆角，使用不透明浮层底色和细边框，通过 Portal 在选区上方定位，
 * 避免正文滚动容器裁切；按下时保留原生选区，点击后交由调用方执行引用。
 */

import { createPortal } from "react-dom";
import { use_theme_portal_container } from "./theme-container";
import { pill_action_button_class_name, pill_action_surface_class_name } from "./pill-action-styles";

/** 选区引用按钮的展示与操作参数。 */
export interface SelectionQuoteButtonProps {
  /** 当前语言的引用操作名称，同时作为按钮的可访问名称。 */
  label: string;
  /** 按钮水平中心在视口中的坐标，单位为 CSS 像素。 */
  viewport_x: number;
  /** 按钮下边缘在视口中的坐标，单位为 CSS 像素。 */
  viewport_y: number;
  /** 点击引用时执行，由调用方读取已冻结的选区并清理临时状态。 */
  on_quote(): void;
}

/** 在选区上方展示单操作胶囊，保持原生按钮的键盘操作语义。 */
export function SelectionQuoteButton({ label, viewport_x, viewport_y, on_quote }: SelectionQuoteButtonProps) {
  const theme_container = use_theme_portal_container();
  if (theme_container === null) return null;
  return createPortal(<div
    className={`fixed z-50 inline-flex h-(--ui-control-height-32) w-fit -translate-x-1/2 -translate-y-full items-center ${pill_action_surface_class_name}`}
    style={{ left: viewport_x, top: viewport_y }}
    onPointerDown={(event) => event.preventDefault()}
  >
    <button
      type="button"
      className={pill_action_button_class_name}
      onClick={on_quote}
    >{label}</button>
  </div>, theme_container ?? document.body);
}
