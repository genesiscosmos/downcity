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
  DowncitySettingGroupProps,
  DowncitySettingItemProps,
  DowncitySettingSectionProps,
  DowncitySettingsContainerProps,
  DowncitySettingListProps,
} from "../types/components";

function SettingsContainer({
  children,
  className,
}: DowncitySettingsContainerProps) {
  return (
    <div
      data-slot="settings-container"
      className={cn("dc-settings-container", className)}
    >
      {children}
    </div>
  );
}

function SettingSection({
  title,
  description,
  action,
  children,
  className,
}: DowncitySettingSectionProps) {
  return (
    <section
      data-slot="setting-section"
      className={cn("dc-setting-section", className)}
    >
      {title || description || action ? (
        <header className="dc-setting-section-header">
          <div className="dc-setting-section-heading">
            {title ? (
              <h2 className="dc-setting-section-title">{title}</h2>
            ) : null}
            {description ? (
              <p className="dc-setting-section-description">
                {description}
              </p>
            ) : null}
          </div>
          {action ? (
            <div className="dc-setting-section-action">{action}</div>
          ) : null}
        </header>
      ) : null}
      <div className="dc-setting-section-content">{children}</div>
    </section>
  );
}

function SettingGroup({ children, className, ...props }: DowncitySettingGroupProps) {
  return (
    <div
      data-slot="setting-group"
      data-surface="card"
      className={cn(
        "dc-setting-group",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

function SettingItem({
  label,
  description,
  children,
  className,
}: DowncitySettingItemProps) {
  return (
    <div
      data-slot="setting-item"
      className={cn(
        "dc-setting-item",
        className,
      )}
    >
      <div className="dc-setting-item-content">
        <div className="dc-setting-label">{label}</div>
        {description ? (
          <p className="dc-setting-description">{description}</p>
        ) : null}
      </div>
      <div className="dc-setting-item-control">{children}</div>
    </div>
  );
}

function InfoRow({ label, children, className }: DowncityInfoRowProps) {
  return (
    <div
      data-slot="info-row"
      className={cn(
        "dc-info-row",
        className,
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
function CollapsibleSettingGroup({ title, leading, count, children, defaultOpen = true, className }: DowncityCollapsibleSettingGroupProps) {
  const [is_open, set_is_open] = useState(defaultOpen);
  return <SettingGroup className={className}><button type="button" aria-expanded={is_open} className="dc-setting-disclosure" onClick={() => set_is_open((current_value) => !current_value)}>{leading ? <span className="dc-setting-disclosure-leading">{leading}</span> : null}<span className="dc-setting-disclosure-title">{title}</span>{typeof count === "number" ? <span className="dc-setting-count">{count}</span> : null}<ChevronDownIcon className="dc-setting-chevron" /></button>{is_open ? <div className="dc-setting-disclosure-content">{children}</div> : null}</SettingGroup>;
}

/** 设置列表的加载与空状态容器。 */
function SettingList({ children, empty, loading = false, className }: DowncitySettingListProps) {
  if (loading) return <div className={cn("dc-setting-list-message", className)}>Loading…</div>;
  if (!children && empty) return <div className={cn("dc-setting-list-message", className)}>{empty}</div>;
  return <div className={cn("dc-setting-list", className)}>{children}</div>;
}

export { CollapsibleSettingGroup, InfoRow, SettingGroup, SettingItem, SettingList, SettingSection, SettingsContainer };
