/** 筛选菜单共用的选项、图标与受控值契约。 */
import type { ReactElement } from "react";

/** 每组只选一个值，选项与对应字段保持相同类型。 */
export type FilterMenuGroup<T extends Record<string, string>> = {
  [K in keyof T]: {
    /** 该组在受控值中对应的字段。 */ key: K;
    /** 子菜单的标题，同时用作单选组的可访问名称。 */ label: string;
    /** 子菜单触发项的装饰图标；直接展示选项时不绘制。 */ icon?: ReactElement;
    /** 在当前菜单平铺选项，或收进独立子菜单。 */ display?: "inline" | "submenu";
    /** 整组不可选择时禁用触发项与选项。 */ disabled?: boolean;
    /** 由对应字段约束可选值。 */ options: readonly {
      /** 选中时写回的字段值。 */ value: T[K];
      /** 显示在选项和当前值位置的名称。 */ label: string;
      /** 可选的完整说明，用于长名称或区分同名资源。 */ title?: string;
      /** 仅禁用当前选项。 */ disabled?: boolean;
    }[];
  }
}[keyof T];

/** 受控筛选菜单。默认值用于判断激活和清除，不保存搜索词或执行数据过滤。 */
export interface FilterMenuProps<T extends Record<string, string>> {
  /** 独立触发按钮的可访问名称。 */ label: string;
  /** 恢复默认条件的菜单项名称。 */ clear_label: string;
  /** 清除操作的可选装饰图标。 */ clear_icon?: ReactElement;
  /** 各字段当前选中的值。 */ value: T;
  /** 用于判定是否启用筛选及执行清除操作的值。 */ default_value: NoInfer<T>;
  /** 按菜单顺序排列的筛选字段。 */ groups: readonly FilterMenuGroup<NoInfer<T>>[];
  /** 清除全部时不传字段名，宿主一次更新所有关联条件。 */
  on_value_change(next: NoInfer<T>, key?: keyof NoInfer<T>): void;
}
