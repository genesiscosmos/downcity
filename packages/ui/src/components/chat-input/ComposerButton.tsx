/**
 * 输入底栏统一使用 Button 的交互与主题状态。显式指定图标模式，避免加载、
 * 本地化文案或菜单触发器的 children 变化导致按钮在正圆与胶囊之间跳动。
 */
import { forwardRef, type ComponentPropsWithoutRef } from "react";
import { cn } from "../../lib/utils";
import { Button } from "../button";

type ComposerButtonProps = Omit<ComponentPropsWithoutRef<typeof Button>, "size" | "shape" | "variant"> & {
  /** 纯图标操作占一个固定方格；文字操作按内容宽度显示。 */
  icon_only?: boolean;
  /** 仅提交和停止操作使用实色，其余操作使用透明底。 */
  variant?: "ghost" | "primary";
};

export const ComposerButton = forwardRef<HTMLButtonElement, ComposerButtonProps>(function composer_button(
  { icon_only, variant = "ghost", className, ...props }, ref,
) {
  return <Button {...props} ref={ref} variant={variant} shape="pill" size={icon_only ? "icon" : "default"}
    className={cn("dc-composer-button", icon_only && "dc-composer-button-icon", className)} />;
});
