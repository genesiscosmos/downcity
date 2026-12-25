/** List 基础布局组件的展示契约，业务数据与操作由调用方持有。 */
import type { ComponentPropsWithoutRef, MouseEventHandler, ReactNode } from "react";

/** 无背景的普通列表。容器只处理排列与间距，也可接收原生布局和无障碍属性。 */
export type ListProps = ComponentPropsWithoutRef<"div">;

/** List.Panel 的展示参数。 */
export interface ListPanelProps {
  /** 列表行；可直接传入数组。 */ children?: ReactNode;
  /** 附加布局样式。 */ class_name?: string;
  /** 可选的内容配色；面板外壳始终使用父级对象色，省略时内容直接继承。 */
  "data-surface"?: string | null;
  /** 行分隔和圆角布局，默认 raised；嵌入详情时可选择 inset。 */ variant?: "raised" | "inset";
  /** 可选的组标题。 */ label?: ReactNode;
  /** 与标题一起显示的前置图标。 */ leading?: ReactNode;
  /** 加载时替代列表正文，优先于空状态。 */ loading?: boolean;
  /** 加载时的自定义提示，默认显示 Loading…。 */ loading_label?: ReactNode;
  /** 没有可显示的直接子项时展示的内容。 */ empty?: ReactNode;
  /** 可选的数量提示。 */ count?: number;
  /** 独立于折叠触发器的操作。 */ action?: ReactNode;
  /** 标题操作在悬停、键盘聚焦或菜单打开时显示，触屏保持可见。 */ reveal_action?: boolean;
  /** 是否允许折叠有标题的组。 */ collapsible?: boolean;
  /** 有标题的组首次挂载时是否展开。 */ default_expanded?: boolean;
}

/** List.Item 的展示参数。 */
export interface ListItemProps {
  /** 行名称，可组合关联表单的 label。 */ label: ReactNode;
  /** 行说明或轻量语义标签。 */ description?: ReactNode;
  /** 左侧图标、头像或其他展示内容。 */ leading?: ReactNode;
  /** 行尾控件。 */ children?: ReactNode;
  /** default 最小行高 56px；compact 最小行高 48px。 */ size?: "default" | "compact";
  /** constrained 限制尾部为行宽 55%；content 保留控件本身宽度。 */ trailing_layout?: "constrained" | "content";
  /** 整行主操作，保留 Shift 等修饰键；行尾操作与主按钮独立。 */ on_click?: MouseEventHandler<HTMLButtonElement>;
  /** 自定义标题时为主按钮提供纯文本名称和悬停提示。 */ title?: string;
  /** 传入布尔值启用可切换的选中反馈，不传时为普通操作。 */ selected?: boolean;
  /** 是否禁止整行交互。 */ disabled?: boolean;
  /** 宿主补充的行布局。 */ class_name?: string;
}

/** List.Action 的展示参数。 */
export interface ListActionProps {
  /** 主操作对应的项目是否选中；按钮的可访问选中状态由调用方声明。 */ selected?: boolean;
  /** 禁用整行，包括所有快捷操作和菜单入口。 */ disabled?: boolean;
  /** 默认最小行高 56px；紧凑的单行操作使用 compact，最小行高 36px。 */ size?: "default" | "compact";
  /** 同一行内的主体标签按钮与操作入口，禁止在标签按钮中嵌套其他按钮。 */ children: ReactNode;
  /** 仅补充操作位留白等布局，不在内部按钮上重复绘制行底色。 */ class_name?: string;
}

/** List.Button 的展示参数。 */
export interface ListButtonProps {
  /** 动作名称。 */ label: string;
  /** 动作说明。 */ description?: string;
  /** 左侧图标。 */ icon?: ReactNode;
  /** 右侧摘要或图标。 */ trailing?: ReactNode;
  /** 是否选中。 */ active?: boolean;
  /** 用户激活动作行时调用。 */ on_select(): void;
}
