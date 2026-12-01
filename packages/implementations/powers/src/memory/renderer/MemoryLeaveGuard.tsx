/** Memory 独立详情 tab 的输入保护；只向宿主登记关闭检查，不传递或保存草稿内容。 */
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { PowerRendererUi } from "@downcity/city/power/react";

/** 宿主注入当前详情关闭前的检查，返回注销函数。 */
export interface MemoryDetailGuardOptions {
  /** 关闭当前记忆 tab 前等待检查；false 保留 tab 与输入，切换其他页面无需丢弃草稿。 */
  register_leave_guard?: (guard: () => boolean | Promise<boolean>) => () => void;
}

/** 一个编辑区的临时状态，只在组件内存中读取。 */
interface MemoryInputState {
  /** 内容或标题尚未提交。 */ dirty: boolean;
  /** 写入请求正在执行，禁止导航。 */ busy: boolean;
}
const input_guard_context = createContext<((read: () => MemoryInputState) => () => void) | undefined>(undefined);

/** 每个详情 tab 独立拥有检查集合，异步确认期间使用最新提交状态。 */
export function MemoryLeaveGuard({ options, ui, children }: {
  /** 当前受信宿主的导航适配。 */ options: MemoryDetailGuardOptions;
  /** 宿主统一确认对话框。 */ ui: Pick<PowerRendererUi, "confirm">;
  /** 当前集合、新建或详情。 */ children: ReactNode;
}) {
  const [checks] = useState(() => new Set<() => MemoryInputState>());
  const confirm = useRef(ui.confirm);
  confirm.current = ui.confirm;
  const [register] = useState(() => (read: () => MemoryInputState) => { checks.add(read); return () => { checks.delete(read); }; });
  useEffect(() => options.register_leave_guard?.(() => {
    const states = [...checks].map((read) => read());
    if (states.some((state) => state.busy)) return false;
    if (!states.some((state) => state.dirty)) return true;
    return confirm.current({ title: "放弃未保存的记忆修改？", description: "关闭后将清除当前尚未保存的输入。", action: "放弃并关闭" })
      .then((allowed) => allowed && ![...checks].some((read) => read().busy));
  }), [checks, options]);
  useEffect(() => {
    const before_unload = (event: BeforeUnloadEvent) => {
      if (![...checks].some((read) => { const state = read(); return state.dirty || state.busy; })) return;
      event.preventDefault(); event.returnValue = "";
    };
    window.addEventListener("beforeunload", before_unload);
    return () => window.removeEventListener("beforeunload", before_unload);
  }, [checks]);
  return <input_guard_context.Provider value={register}>{children}</input_guard_context.Provider>;
}

/** 同步登记最新状态，成功保存后立即解除草稿确认。 */
export function use_memory_input_guard(read: () => MemoryInputState): void {
  const register = useContext(input_guard_context);
  const current = useRef(read);
  current.current = read;
  useLayoutEffect(() => register?.(() => current.current()), [register]);
}
