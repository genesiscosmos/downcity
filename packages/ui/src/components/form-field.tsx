/**
 * Downcity FormField 无表单库字段布局。
 *
 * 关键说明（中文）
 * - 仅组织标签、说明、错误与控件。
 * - 状态与校验由宿主或任意表单库拥有。
 */

import { cn } from "../lib/utils";
import type { DowncityFormFieldProps } from "../types/components";

function FormField({ label, description, error, required = false, children, horizontal = false, className }: DowncityFormFieldProps) {
  if (horizontal) {
    return <div className={cn("flex items-center justify-between gap-4 dc-form-row rounded-control px-3 py-2 transition-colors", className)}><div className="min-w-0"><div className="dc-form-label text-sm">{label}{required ? <span className="ml-0.5 dc-form-error">*</span> : null}</div>{description ? <div className="dc-form-description text-xs">{description}</div> : null}</div><div className="shrink-0">{children}</div></div>;
  }
  return <div className={cn("flex flex-col gap-2", className)}><div className="flex flex-col gap-0.5 px-1"><div className="dc-form-label text-sm">{label}{required ? <span className="ml-0.5 dc-form-error">*</span> : null}</div>{description ? <div className="dc-form-description text-xs">{description}</div> : null}</div>{children}{error ? <div className="px-1 text-xs dc-form-error">{error}</div> : null}</div>;
}

export { FormField };
