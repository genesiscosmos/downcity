"use client";

/**
 * Downcity Toaster 组件。
 *
 * 关键说明（中文）
 * - 通知正文、说明、状态图标与操作按钮统一消费 toast 颜色契约。
 * - Sonner 原位渲染并继承所属 ThemeContainer，不创建独立主题或移出主题容器。
 * - 保留 Sonner 的定位、计时、堆叠和滑动；合并调用方的 slot 样式、图标和 ref。
 */

import { forwardRef, type CSSProperties } from "react";
import { CircleCheckIcon, InfoIcon, Loader2Icon, OctagonXIcon, TriangleAlertIcon } from "lucide-react";
import { Toaster as Sonner, type ToastClassnames } from "sonner";

import type { DowncityToasterProps } from "../types/components";
import { cn } from "../lib/utils";

/** 这些类由已安装 Sonner 版本的实际 slot API 接收；状态类位于 toast 根节点。 */
const toast_class_names: ToastClassnames = {
  toast: "dc-toast",
  title: "dc-toast-title",
  description: "dc-toast-description",
  content: "dc-toast-content",
  icon: "dc-toast-icon",
  loader: "dc-toast-loader",
  closeButton: "dc-toast-close",
  actionButton: "dc-toast-action",
  cancelButton: "dc-toast-cancel",
  default: "dc-toast-default",
  loading: "dc-toast-loading",
  success: "dc-toast-success",
  warning: "dc-toast-warning",
  info: "dc-toast-info",
  error: "dc-toast-error",
};

const Toaster = forwardRef<HTMLElement, DowncityToasterProps>(function Toaster({
  theme: _legacy_theme,
  className: class_name,
  icons,
  style,
  toastOptions: toast_options,
  ...props
}, ref) {
  const merged_class_names: ToastClassnames = {
    ...toast_options?.classNames,
    ...Object.fromEntries(Object.entries(toast_class_names).map(([slot, default_class_name]) => [
      slot,
      cn(default_class_name, toast_options?.classNames?.[slot as keyof ToastClassnames]),
    ])),
  };
  return (
    <Sonner
      {...props}
      ref={ref}
      className={cn("dc-toaster toaster group", class_name)}
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
        ...icons,
      }}
      style={
        {
          "--normal-bg": "var(--toast-background)",
          "--normal-text": "var(--toast-foreground)",
          "--normal-border": "var(--toast-border)",
          "--success-bg": "var(--toast-success-background)",
          "--success-text": "var(--toast-success-foreground)",
          "--success-border": "var(--toast-success-border)",
          "--info-bg": "var(--toast-info-background)",
          "--info-text": "var(--toast-info-foreground)",
          "--info-border": "var(--toast-info-border)",
          "--warning-bg": "var(--toast-warning-background)",
          "--warning-text": "var(--toast-warning-foreground)",
          "--warning-border": "var(--toast-warning-border)",
          "--error-bg": "var(--toast-error-background)",
          "--error-text": "var(--toast-error-foreground)",
          "--error-border": "var(--toast-error-border)",
          "--border-radius": "var(--ui-radius-surface)",
          ...style,
        } as CSSProperties
      }
      toastOptions={{ ...toast_options, classNames: merged_class_names }}
    />
  );
});
Toaster.displayName = "Toaster";

export { Toaster };
