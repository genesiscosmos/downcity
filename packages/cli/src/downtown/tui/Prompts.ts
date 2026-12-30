/** Downtown 业务侧只校验值、处理取消与选项映射，屏幕交给 Go 终端。 */
import { t } from '@/shared/CliLocale.js';
import { choose_index, read_field, review_page } from './NativeTerminal.js';
import type { prompt_confirm_input, prompt_select_input, prompt_text_input } from '../types/Prompt.js';

const cancelled = Symbol('cancelled');
export function isCancel(value: unknown): boolean { return value === cancelled; }

export async function select(input: prompt_select_input): Promise<unknown> {
  const index = await choose_index(input.message, input.options);
  return index === undefined ? cancelled : input.options[index]?.value;
}

export function text(input: prompt_text_input) { return run_text_prompt(input, false); }
export function password(input: prompt_text_input) { return run_text_prompt(input, true); }

export async function confirm(input: prompt_confirm_input): Promise<unknown> {
  if (input.details && !await review_page(input.message, input.details)) return cancelled;
  const options = [
    { label: t({ zh: '否', en: 'No' }), value: false },
    { label: t({ zh: '是', en: 'Yes' }), value: true },
  ];
  const index = await choose_index(input.message, options, input.initialValue === true ? 1 : 0);
  return index === undefined ? cancelled : options[index]?.value;
}

async function run_text_prompt(input: prompt_text_input, secret: boolean): Promise<unknown> {
  let title = input.message;
  for (;;) {
    const value = await read_field(title, input.initialValue ?? input.placeholder, secret);
    if (value === undefined) return cancelled;
    const result = input.validate?.(value);
    if (typeof result !== 'string') return value;
    title = `${input.message}\n${result || 'Invalid input'}`;
  }
}

export function intro(_message: string): void {
  // 关键点（中文）：全屏 TUI 下不额外打印 intro，避免破坏当前屏幕。
}

/**
 * clack 兼容：log。
 */
export const log = {
  info(message: string): void {
    console.log(message);
  },
  error(message: string): void {
    console.error(message);
  },
  success(message: string): void {
    console.log(message);
  },
};
