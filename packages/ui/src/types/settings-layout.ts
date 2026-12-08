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
  /** plain 不增加正文留白；inset 使用下沉表面；padded 仅提供正文留白。 */ variant?: "plain" | "inset" | "padded";
  /** 分区内容。 */ children: ReactNode;
  /** 宿主补充的分区布局。 */ class_name?: string;
}

/** SettingGroup 的展示参数。 */
export interface DowncitySettingGroupProps {
  /** 设置行。 */ children: ReactNode;
  /** 附加布局样式。 */ class_name?: string;
  /** 设置页使用 raised，共用详情面板可显式选择 inset。 */ variant?: "raised" | "inset";
  /** 可选的组标题。 */ label?: ReactNode;
  /** 可选的数量提示。 */ count?: number;
  /** 独立于折叠触发器的操作。 */ action?: ReactNode;
  /** 是否允许折叠有标题的组。 */ collapsible?: boolean;
  /** 有标题的组首次挂载时是否展开。 */ default_expanded?: boolean;
}

/** SettingItem 的展示参数。 */
export interface DowncitySettingItemProps {
  /** 设置名称，可组合关联表单的 label。 */ label: ReactNode;
  /** 设置说明或轻量语义标签。 */ description?: ReactNode;
  /** 左侧语义图标或选择控件。 */ leading?: ReactNode;
  /** 行尾控件。 */ children?: ReactNode;
  /** default 最小行高 56px；compact 最小行高 48px。 */ size?: "default" | "compact";
  /** constrained 限制尾部为行宽 55%；content 保留控件本身宽度。 */ trailing_layout?: "constrained" | "content";
  /** 可选的整行操作，尾部控件不触发该操作。 */ on_click?: () => void;
  /** 是否禁止整行交互。 */ disabled?: boolean;
  /** 宿主补充的行布局。 */ class_name?: string;
}

/** SettingActionRow 的展示参数。 */
export interface DowncitySettingActionRowProps {
  /** 同一行内的主体标签按钮与操作入口，禁止在标签按钮中嵌套其他按钮。 */ children: ReactNode;
  /** 仅补充操作位留白等布局，不在内部按钮上重复绘制行底色。 */ class_name?: string;
}

/** SettingActionItem 的展示参数。 */
export interface DowncitySettingActionItemProps {
  /** 动作名称。 */ label: string;
  /** 动作说明。 */ description?: string;
  /** 左侧图标。 */ icon?: ReactNode;
  /** 右侧摘要或图标。 */ trailing?: ReactNode;
  /** 是否选中。 */ active?: boolean;
  /** 进入配置页。 */ on_select(): void;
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
