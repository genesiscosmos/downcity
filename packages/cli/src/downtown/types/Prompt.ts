/** Downtown 业务输入约束。仅展示字段进入终端，回调与原始值属于当前操作。 */
export interface prompt_select_option {
  /** 展示标签。 */
  label: string;
  /** 选中后返回的业务值。 */
  value: unknown;
  /** 详情提示。 */
  hint?: string;
  /** 是否为不可选择分组项。 */
  disabled?: boolean;
}

export interface prompt_select_input {
  /** prompt 标题。 */
  message: string;
  /** 选项列表。 */
  options: prompt_select_option[];
}

export interface prompt_text_input {
  /** prompt 标题。 */
  message: string;
  /** 初始值。 */
  initialValue?: string;
  /** 占位提示。 */
  placeholder?: string;
  /** 校验函数，返回 true / undefined 表示通过，返回 string 表示错误信息。 */
  validate?: (value: string) => string | true | undefined;
}

export interface prompt_confirm_input {
  /** prompt 标题。 */
  message: string;
  /** 确认前展示的可滚动详情，避免长命令和多进程信息被标题截断。 */
  details?: string;
  /** 初始确认值。 */
  initialValue?: boolean;
}
