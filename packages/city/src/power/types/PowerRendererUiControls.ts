/** Power 共享控件的宿主适配协议；保持原生分组、焦点恢复与展开语义。 */
import type { ReactNode, Ref } from "react";

/** Button 附加的原生交互语义，与视觉尺寸及变体独立。 */
export interface PowerRendererButtonControlProps {
  /** 保存或取消折叠后恢复焦点的原生按钮引用。 */
  readonly button_ref?: Ref<HTMLButtonElement>;
  /** 该按钮控制的区域是否展开；普通动作按钮不设置。 */
  readonly aria_expanded?: boolean;
  /** 被控制区域的 DOM ID；区域挂载时传入。 */
  readonly aria_controls?: string;
}

/** 原生单选的共享端口，宿主统一绘制，浏览器负责同名分组与方向键。 */
export interface PowerRendererRadioProps {
  /** 关联可见 label 的 DOM ID。 */
  readonly id: string;
  /** 当前挂载表单内唯一的组名；同组所有选项使用相同值。 */
  readonly name: string;
  /** 当前选项的稳定值。 */
  readonly value: string;
  /** 当前选项是否选中。 */
  readonly checked: boolean;
  /** 保存和测试期间禁止选择。 */
  readonly disabled?: boolean;
  /** 用户实际选中该选项时调用；不在程序更新 checked 时触发。 */
  readonly on_select: () => void;
}

/** 宿主注入的共享选择控件集合。 */
export interface PowerRendererUiControls {
  /** 使用宿主 choice 皮肤的原生单选，保留 label 与键盘分组。 */
  readonly Radio: (props: PowerRendererRadioProps) => ReactNode;
}
