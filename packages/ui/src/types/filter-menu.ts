/** 每组只选一个值，选项与对应字段保持相同类型。 */
export type FilterMenuGroup<T extends Record<string, string>> = {
  [K in keyof T]: {
    key: K;
    label: string;
    display?: "inline" | "submenu";
    disabled?: boolean;
    options: readonly { value: T[K]; label: string; title?: string; disabled?: boolean }[];
  }
}[keyof T];

/** 受控筛选菜单。默认值用于判断激活和清除，不保存搜索词或执行数据过滤。 */
export interface FilterMenuProps<T extends Record<string, string>> {
  label: string;
  clear_label: string;
  value: T;
  default_value: NoInfer<T>;
  groups: readonly FilterMenuGroup<NoInfer<T>>[];
  /** 清除全部时不传字段名，宿主一次更新所有关联条件。 */
  on_value_change(next: T, key?: keyof T): void;
}
