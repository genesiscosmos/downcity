/**
 * Downcity Settings 设置布局组件组。
 *
 * 关键说明（中文）
 * - 只表达设置页的稳定信息层级，不维护表单值或保存生命周期。
 * - 宿主通过组合具体控件决定业务语义，UI 包只负责结构和视觉一致性。
 */

import { cn } from "../lib/utils";
import type { DowncityInfoRowProps } from "../types/components";

export {
  SettingsContainer,
  SettingSection,
  SettingsHeader,
  SettingsMainContent,
} from "./settings-layout";

export function InfoRow({ label, children, className: class_name }: DowncityInfoRowProps) {
  return (
    <div
      data-slot="info-row"
      className={cn(
        "dc-info-row",
        class_name,
      )}
    >
      <span className="dc-info-label">{label}</span>
      <span className="dc-info-value">
        {children}
      </span>
    </div>
  );
}
