/** 状态面板内部按钮的视觉契约；沿用公共 Button 的交互、原生属性与 ref。 */
import type { ComponentProps } from "react";
import type { Button } from "../components/button";

/** 仅供状态面板及其交互表单共用，不增加公共 Button 的规格。 */
export interface StatusPanelButtonProps extends Omit<ComponentProps<typeof Button>, "variant" | "size"> {
  /** 普通操作使用透明背景；确认和提交使用主题主色。 */
  variant?: "default" | "primary";
  /** 行内操作与图标按钮高 24px；两种表单操作均高 32px，沿用公共按钮的默认圆角。 */
  size?: "compact" | "icon" | "inline-icon" | "chat-action" | "action";
}
