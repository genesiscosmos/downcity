/**
 * 输入底栏统一使用 Button 的交互与主题状态。显式指定图标模式，避免加载、
 * 本地化文案或菜单触发器的 children 变化导致按钮在正圆与胶囊之间跳动。
 */
import { forwardRef, type ComponentPropsWithoutRef } from "react";
import { cn } from "../../lib/utils";
import { Button } from "../button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../tooltip";

type ComposerButtonProps = Omit<ComponentPropsWithoutRef<typeof Button>, "size" | "shape" | "variant"> & {
  /** 纯图标操作占一个固定方格；文字操作按内容宽度显示。 */
  icon_only?: boolean;
  /** 仅提交和停止操作使用实色，其余操作使用透明底。 */
  variant?: "ghost" | "primary";
};

export const ComposerButton = forwardRef<HTMLButtonElement, ComposerButtonProps>(function composer_button(
  { icon_only, variant = "ghost", className, title, ...props }, ref,
) {
  // Tooltip 和菜单共用锚点。仅菜单传入的展开状态可以触发输入框的弹层配色。
  const button = <Button data-popup-open={undefined} {...props} ref={ref} variant={variant} shape="pill" size={icon_only ? "icon" : "default"}
    className={cn("dc-composer-button", icon_only && "dc-composer-button-icon", className)} />;
  // 共用真实按钮作为定位点，保留菜单触发器的 ref、分类 id 和键盘焦点。
  // 提示由 SDK 单独呈现，避免浏览器稍后再弹一次原生 title。
  const hint = title || (icon_only ? props["aria-label"] : undefined);
  if (!hint) return button;
  const expanded = props["aria-expanded"];
  return <Tooltip disableHoverablePopup disabled={props.disabled || expanded === true || expanded === "true"}>
    <TooltipTrigger id={props.id} delay={0} render={button} />
    <TooltipContent className="max-w-72 wrap-anywhere">{hint}</TooltipContent>
  </Tooltip>;
});
