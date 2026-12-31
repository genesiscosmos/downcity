/**
 * Downtown 的业务流程保留本地对象，Go 仅渲染可见字段并收集回答。
 * 同一次操作只能有一个未答复的页面，序号失配或通道关闭时直接中断。
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { createInterface } from 'node:readline';
import { open_terminal_channel } from '@/shared/OperationPipe.js';
import { getCliLocale } from '@/shared/CliLocale.js';
import type { ServerProfile } from '../types/DowntownRegistry.js';
import { CliError } from '@/shared/CliError.js';
import type { admin_tui_table_input, admin_tui_select_option } from '../types/AdminTui.js';

const terminal = new AsyncLocalStorage<(screen: object) => Promise<unknown>>();

/** 首帧为固定操作。此后只允许当前异步调用路径读取本次终端回答。 */
export async function run_terminal_operation(run: (request: string) => Promise<void>): Promise<void> {
  const channel = open_terminal_channel();
  const input = createInterface({ input: channel, crlfDelay: Infinity });
  const lines = input[Symbol.asyncIterator]();
  let id = 0;
  let pending = false;
  async function read_line(): Promise<string> {
    const line = await lines.next();
    if (line.done) throw Error('Terminal disconnected');
    return line.value;
  }
  async function exchange(screen: object): Promise<unknown> {
    if (pending || channel.destroyed) throw Error('Terminal unavailable');
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw new CliError({ title: 'Interactive input requires a terminal' });
    pending = true;
    try {
      channel.write(JSON.stringify({ ...screen, id: ++id, locale: getCliLocale() }) + '\n');
      const response = JSON.parse(await read_line());
      if (response?.id !== id) throw Error('Unexpected terminal response');
      return response.answer;
    } finally { pending = false; }
  }
  try {
    const request = await read_line();
    await terminal.run(exchange, run, request);
  } finally {
    input.close();
    channel.destroy();
  }
}

function display(screen: object) {
  const exchange = terminal.getStore();
  if (!exchange) throw Error('No active terminal');
  return exchange(screen);
}

/** 只发送显示信息，不允许值、会话或连接凭据被序列化为选项。 */
export async function choose_index(title: string, options: readonly Pick<admin_tui_select_option, 'label' | 'hint' | 'disabled'>[], initial = 0): Promise<number | undefined> {
  const items = options.map(({ label, hint, disabled }) => ({ label, hint, disabled }));
  const index = await display({ kind: 'select', title, items, initial });
  if (index === null) return;
  if (typeof index !== 'number' || !Number.isInteger(index) || !items[index] || items[index].disabled) throw Error('Invalid selection');
  return index;
}

/** 占位文案仅用于提示，用户未提交时不代填，包括密码输入。 */
export async function read_field(title: string, placeholder?: string, secret = false) {
  const value = await display({ kind: secret ? 'password' : 'text', title, placeholder: secret ? undefined : placeholder });
  if (value === null) return;
  if (typeof value !== 'string') throw Error('Invalid input');
  return value;
}

export async function review_page(title: string, content: string) {
  return await display({ kind: 'page', title, content }) === true;
}

export async function show_page(title: string, content: string) {
  await review_page(title, content);
}

export async function show_table({ title, columns, rows, empty_message }: admin_tui_table_input) {
  if (!rows.length) return show_page(title, empty_message ?? '—');
  await display({ kind: 'table', title, columns, rows: rows.map(row => row.cells) });
}

export async function with_loading<T>(title: string, task: () => Promise<T>): Promise<T> {
  await display({ kind: 'loading', title });
  try { return await task(); }
  finally { await display({ kind: 'loading', title: '' }); }
}

/** 只投影非敏感字段；回复是精确快照下标或预定义操作，凭据、配置快照和实际连接地址留在运行时。 */
export function select_dashboard(servers: readonly ServerProfile[]): Promise<unknown> {
  return display({ kind: 'dashboard', servers: servers.map(server => {
    const url = new URL(server.base_url);
    return {
      name: server.name, url: url.origin + url.pathname, status: server.status, target: server.target,
      project_dir: server.project_dir, log_path: server.log_path, admin_id: server.admin_id, port: server.port,
    };
  }) });
}
