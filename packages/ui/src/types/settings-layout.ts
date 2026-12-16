/** 设置页展示契约；表单值、保存和业务导航由宿主负责。 */

import type { ReactNode } from "react";

/** SettingsContainer 的展示参数。 */
export interface DowncitySettingsContainerProps {
  /** 设置分区。 */ children: ReactNode;
  /** 宿主补充的正文布局。 */ class_name?: string;
}

/** SettingSection 的展示参数。 */
export interface DowncitySettingSectionProps {
  /** 分区标题，可组合 Power 的计数或状态。 */ title?: ReactNode;
  /** 分区说明，可组合宿主共享内容。 */ description?: ReactNode;
  /** 分区右侧操作。 */ action?: ReactNode;
  /** 窄宽度下允许标题和操作分别换行。 */ wrap_actions?: boolean;
  /** 可在正文根节点显式选择应用定义的配色。 */ "data-surface"?: string | null;
  /** plain 只布局；inset 在留白内使用宿主对象色；padded 仅提供正文留白。 */ variant?: "plain" | "inset" | "padded";
  /** 分区内容。 */ children: ReactNode;
  /** 宿主补充的分区布局。 */ class_name?: string;
}

/** SettingsHeader 的展示参数。 */
export interface DowncitySettingsHeaderProps {
  /** 标题。 */ title: string;
  /** 说明。 */ description: string;
}

/** SettingsMainContent 的展示参数。 */
export interface DowncitySettingsMainContentProps {
  /** 设置正文。 */ children: ReactNode;
}
