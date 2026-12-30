/** 仅供源码中的独立 TUI 示例注入输入方法；生产运行时只使用 Go 请求通道。 */
import prompts from './Prompts.js';
import type { LoginTerminal, DowntownAuthMethod } from '../types/DowntownAuth.js';

export const tui_login_terminal: LoginTerminal = {
  async choose(choices) {
    if (!choices.length) return null;
    const result = await prompts({ type: 'select', name: 'method', message: 'Sign in', choices }) as { method?: DowntownAuthMethod };
    return result.method ?? null;
  },
  async read(field) {
    const result = await prompts({ type: field === 'email' ? 'text' : 'password', name: 'answer', message: field }) as { answer?: string };
    if (!result.answer) throw Error('Sign-in cancelled');
    return result.answer;
  },
  browser() { console.log('Complete sign-in in your browser.'); },
};
