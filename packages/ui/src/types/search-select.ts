/** SearchSelect 的受控单选数据与触发器契约；搜索同时匹配名称和补充说明。 */

import type { ReactElement, ReactNode } from "react";

/** 搜索选择列表中的一个候选项；value 必须在当前列表中唯一。 */
export interface SearchSelectItem {
  /** 持久选中值，同时作为列表项的稳定标识；不使用显示名称作为身份。 */
  value: string;
  /** 主行显示名称，同时参与不区分大小写的包含搜索。 */
  label: string;
  /** 可选的第二行说明，同时参与搜索；长说明截断后可通过原生 title 查看。 */
  description?: string;
  /** 主行前方的可选装饰图标，由调用方提供业务含义。 */
  icon?: ReactNode;
}

/** 使用自定义按钮触发的搜索单选；Base UI 管理打开状态与键盘导航。 */
export interface SearchSelectProps {
  /** 完整候选列表；名称和说明的筛选在组件内部完成。 */
  items: readonly SearchSelectItem[];
  /** 当前受控的候选项标识；null 表示尚未选择。 */
  value: string | null;
  /** 用户提交新值时调用；调用方负责更新受控值。 */
  on_value_change(value: string): void;
  /** 自定义按钮元素；必须转发 ref 和原生按钮属性，以保留焦点管理与可访问性。 */
  trigger: ReactElement;
  /** 搜索框占位文字及可访问名称，应由调用方完成本地化。 */
  search_placeholder: string;
  /** 没有匹配项时显示并由屏幕阅读器播报的本地化文字。 */
  empty_message: string;
  /** 禁止打开和选择；原生 disabled 同时传递给触发按钮。 */
  disabled?: boolean;
  /** 浮层相对触发器的方向，默认位于下方。 */
  side?: "top" | "bottom";
  /** 浮层相对触发器的水平对齐，默认对齐起始侧。 */
  align?: "start" | "center" | "end";
}
