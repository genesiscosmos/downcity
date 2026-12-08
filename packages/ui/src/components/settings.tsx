/**
 * Downcity Settings 设置布局组件组。
 *
 * 关键说明（中文）
 * - 只表达设置页的稳定信息层级，不维护表单值或保存生命周期。
 * - 宿主通过组合具体控件决定业务语义，UI 包只负责结构和视觉一致性。
 */

import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "../lib/utils";
import type {
  DowncityCollapsibleSettingGroupProps,
  DowncityInfoRowProps,
  DowncitySettingListProps,
} from "../types/components";

import { SettingGroup } from "./settings-layout";
export {
  SettingsContainer,
  SettingSection,
  SettingGroup,
  SettingItem,
  SettingActionRow,
  SettingActionItem,
  SettingsHeader,
  SettingsMainContent,
} from "./settings-layout";

function InfoRow({ label, children, className: class_name }: DowncityInfoRowProps) {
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

/** 可折叠设置分组，适合低频或进阶配置。 */
function CollapsibleSettingGroup({ title, leading, count, children, defaultOpen: default_open = true, className: class_name }: DowncityCollapsibleSettingGroupProps) {
  const [is_open, set_is_open] = useState(default_open);
  return <SettingGroup class_name={class_name}><button type="button" aria-expanded={is_open} className="dc-setting-disclosure" onClick={() => set_is_open((current_value) => !current_value)}>{leading ? <span className="dc-setting-disclosure-leading">{leading}</span> : null}<span className="dc-setting-disclosure-title">{title}</span>{typeof count === "number" ? <span className="dc-setting-count">{count}</span> : null}<ChevronDownIcon className="dc-setting-chevron" /></button>{is_open ? <div className="dc-setting-disclosure-content">{children}</div> : null}</SettingGroup>;
}

/** 设置列表的加载与空状态容器。 */
function SettingList({ children, empty, loading = false, className: class_name }: DowncitySettingListProps) {
  if (loading) return <div className={cn("dc-setting-list-message", class_name)}>Loading…</div>;
  if (!children && empty) return <div className={cn("dc-setting-list-message", class_name)}>{empty}</div>;
  return <div className={cn("dc-setting-list", class_name)}>{children}</div>;
}

export { CollapsibleSettingGroup, InfoRow, SettingList };
