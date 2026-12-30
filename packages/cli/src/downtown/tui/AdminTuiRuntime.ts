/** Admin 工作区只持有本次会话，业务动作在当前进程内按已核对的选项序号分发。 */
import type { admin_tui_runtime, admin_tui_select_option } from '../types/AdminTui.js';
import { choose_index, read_field, show_page, show_table, with_loading } from './NativeTerminal.js';

export function create_admin_tui_runtime(title = 'Admin'): admin_tui_runtime {
  async function select(section: string, options: admin_tui_select_option[]) {
    const index = await choose_index(section || title, options);
    return index === undefined ? undefined : options[index]?.value;
  }
  return {
    close() { /* 通道由整个操作持有，子页面无资源需要释放。 */ },
    select_nav: select,
    select,
    text: read_field,
    password: section => read_field(section, undefined, true),
    with_loading,
    show_text: show_page,
    show_table,
    show_json: (section, data) => show_page(section, JSON.stringify(data, null, 2) ?? 'null'),
    show_message: (kind, message) => show_page(`${title} · ${kind}`, message),
  };
}
