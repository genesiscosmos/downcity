/** Vibecape 风格 Alert 提示组件组。 */
import type * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../lib/utils";
const alert_variants = cva("relative flex w-full gap-2 rounded-xl px-3 py-2.5 text-sm", { variants: { variant: { default: "", destructive: "" } }, defaultVariants: { variant: "default" } });
/** 提示的语义色由主题角色配对；variant 保留现有提示强度入口。 */
const Alert = ({ className, variant, tone, ...props }: React.ComponentProps<"div"> & VariantProps<typeof alert_variants> & {
  /** 提示内容含义；省略时普通提示为 neutral，destructive 为 danger。 */
  tone?: "neutral" | "brand" | "info" | "success" | "warning" | "danger";
}) => <div role="alert" data-tone={tone ?? (variant === "destructive" ? "danger" : "neutral")} className={cn("dc-alert", alert_variants({ variant }), className)} {...props} />;
const AlertTitle = ({ className, ...props }: React.ComponentProps<"div">) => <div className={cn("font-medium leading-5", className)} {...props} />;
const AlertDescription = ({ className, ...props }: React.ComponentProps<"div">) => <div data-alert-description="" className={cn("text-xs leading-5", className)} {...props} />;
export { Alert, AlertDescription, AlertTitle };
