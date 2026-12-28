/** 本机内置页面能力只回送给当前调用方。上下文结束即失效，后台任务不会继承窗口权限。 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { CityBlockHost } from '../../city/types/CityBlock.js';

export type NativeView = Pick<CityBlockHost, 'confirm_view_action' | 'confirm_view_shell' | 'open_external' | 'show_item_in_folder' | 'write_clipboard_text'>;
export type ViewRequest = {
  [K in keyof NativeView]-?: {
    /** 固定的窗口操作，禁止动态查找客户端方法。 */ operation: K;
    /** 由宿主实际操作生成的参数。 */ input: Parameters<NonNullable<NativeView[K]>>[0];
  }
}[keyof NativeView];

type Send = (request: ViewRequest) => Promise<boolean>;
const current = new AsyncLocalStorage<Send>();
export function is_view_call(method: string) {
  return method === 'builtin.invoke' || method === 'builtin.invoke_config';
}

/** 作用域内仅能发起当前请求的单次原生操作。 */
export async function with_native_view<T>(send: Send, run: () => Promise<T>) {
  let active = true;
  try { return await current.run(request => active ? send(request) : Promise.resolve(false), run); }
  finally { active = false; }
}

async function perform(request: ViewRequest) {
  if (!await current.getStore()?.(request)) throw new Error('Desktop view unavailable');
}

export const native_view_host: NativeView = {
  confirm_view_shell: async input => await current.getStore()?.({ operation: 'confirm_view_shell', input }) === true,
  confirm_view_action: async input => await current.getStore()?.({ operation: 'confirm_view_action', input }) === true,
  open_external: input => perform({ operation: 'open_external', input }),
  show_item_in_folder: input => perform({ operation: 'show_item_in_folder', input }),
  write_clipboard_text: input => perform({ operation: 'write_clipboard_text', input }),
};

/** 客户端明确选择接入的能力；缺失、取消和异常均拒绝。 */
export async function handle_view(view: NativeView | undefined, request: ViewRequest): Promise<boolean> {
  if (!view) return false;
  try {
    switch (request.operation) {
      case 'confirm_view_shell': return await view.confirm_view_shell?.(request.input) === true;
      case 'confirm_view_action': return await view.confirm_view_action?.(request.input) === true;
      case 'open_external': if (!view.open_external) return false; await view.open_external(request.input); return true;
      case 'show_item_in_folder': if (!view.show_item_in_folder) return false; await view.show_item_in_folder(request.input); return true;
      case 'write_clipboard_text': if (!view.write_clipboard_text) return false; await view.write_clipboard_text(request.input); return true;
      default: return false;
    }
  } catch { return false; }
}
