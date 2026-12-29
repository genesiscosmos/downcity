/**
 * BayBar 标签条：横向滚动、仅溢出时的共享总览菜单、roving tabIndex 与关闭后焦点。
 * 所有关闭范围在触发时取最新快照并固定 ID，保存保护和顺序由 store 统一处理。
 * 只滚动标签容器，避免 scrollIntoView 带动外层面板或正文。
 */
import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { TbChevronDown } from "react-icons/tb";
import { Button } from "../button";
import { Menu } from "../menu";
import { BayBarTabItem, type BayBarTabItemProps } from "./baybar-tab-item";

/** 标签条负责测量、导航和焦点。宿主负责资源身份与关闭保护。 */
export interface BayBarTabStripProps {
  /** 按打开顺序排列的全部标签。 */
  tabs: ReadonlyArray<BayBarTabItemProps["tab"]>;
  /** 当前展示标签；也是顺序 Tab 导航的唯一入口。 */
  active_id: string | null;
  /** 面板当前是否可见；重新展开时校正标签滚动位置。 */
  open: boolean;
  /** 标签列表、溢出菜单及四种关闭范围的本地化名称。 */
  labels: BayBarTabItemProps["labels"] & Record<"rail" | "overview", string>;
  /** 切换至已打开的资源。 */
  on_activate(id: string): void;
  /** 批量关闭前固定本次目标，允许宿主执行异步保存确认。 */
  on_close(ids: string[]): void | Promise<unknown>;
  /** 全部关闭或折叠后，焦点返回的面板入口。 */
  fallback_focus(): HTMLElement | null;
  /** 拥有外部状态仓库时，关闭及焦点处理可同步读取最新快照。 */
  read_state?(): Pick<BayBarTabStripProps, "tabs" | "active_id" | "open">;
}

/** 标签与菜单全部退出 Electron 窗口拖拽区域。 */
const no_drag_style = { WebkitAppRegion: "no-drag" } as CSSProperties;

/** 仅在自然宽度超过可用宽度时展示总览。 */
export function BayBarTabStrip(props: BayBarTabStripProps) {
  const { tabs, active_id, open, labels, fallback_focus } = props;
  const latest = useRef(props);
  useLayoutEffect(() => { latest.current = props; });
  const snapshot = () => latest.current.read_state?.() ?? latest.current;
  const strip_ref = useRef<HTMLDivElement>(null);
  const viewport_ref = useRef<HTMLDivElement>(null);
  const track_ref = useRef<HTMLDivElement>(null);
  const [overflow, set_overflow] = useState(false);
  const overview_selected = useRef(false);

  const tab_element = (id: string | null): HTMLElement | null => id
    ? viewport_ref.current?.querySelector<HTMLElement>(`[data-baybar-tab="${CSS.escape(id)}"]`) ?? null
    : null;

  const focus_target = (preferred_id?: string): HTMLElement | null => {
    const state = snapshot();
    if (!state?.open) return fallback_focus();
    return tab_element(preferred_id ?? null) ?? tab_element(state.active_id) ?? fallback_focus();
  };

  const reveal_tab = (id: string | null) => {
    const viewport = viewport_ref.current;
    const element = tab_element(id);
    if (!viewport || !element) return;
    const bounds = element.getBoundingClientRect();
    const visible_bounds = viewport.getBoundingClientRect();
    if (bounds.left < visible_bounds.left) viewport.scrollLeft += bounds.left - visible_bounds.left;
    else if (bounds.right > visible_bounds.right) viewport.scrollLeft += bounds.right - visible_bounds.right;
  };

  useLayoutEffect(() => {
    const strip = strip_ref.current;
    const track = track_ref.current;
    if (!strip || !track) return;
    const measure = () => {
      // 按不含总览按钮时的可用宽度判断，防止按钮自己挤出溢出而无法消失。
      set_overflow(track.scrollWidth > strip.clientWidth + 1);
      reveal_tab(snapshot().active_id ?? null);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    observer.observe(track);
    measure();
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (open) reveal_tab(active_id);
  }, [active_id, tabs, open, overflow]);

  const activate_tab = (id: string, focus: boolean) => {
    props.on_activate(id);
    if (focus) tab_element(id)?.focus({ preventScroll: true });
    reveal_tab(id);
  };

  const close_tabs = (target_id: string, scope: "current" | "others" | "right" | "all") => {
    const state = snapshot();
    if (!state || !state.tabs.some((tab) => tab.id === target_id)) return;
    const index = state.tabs.findIndex((tab) => tab.id === target_id);
    const targets = scope === "current" ? [target_id]
      : scope === "others" ? state.tabs.filter((tab) => tab.id !== target_id).map((tab) => tab.id)
      : scope === "right" ? state.tabs.slice(index + 1).map((tab) => tab.id)
      : state.tabs.map((tab) => tab.id);
    void Promise.resolve(props.on_close(targets)).then(() => {
      requestAnimationFrame(() => {
        const focused = document.activeElement;
        // 保存保护期间用户若已移到正文或其他控件，保留其新焦点。
        if (focused !== document.body && !strip_ref.current?.contains(focused)
          && !(focused instanceof Element && focused.closest('[data-baybar-tab-menu="true"]'))) return;
        const unchanged = targets.every((id) => snapshot().tabs.some((tab) => tab.id === id));
        focus_target(unchanged ? target_id : undefined)?.focus({ preventScroll: true });
      });
    });
  };

  const handle_key_down = (event: KeyboardEvent<HTMLDivElement>, id: string) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === "Delete") {
      event.preventDefault();
      close_tabs(id, "current");
      return;
    }
    const index = tabs.findIndex((tab) => tab.id === id);
    if (index === -1 || !tabs.length) return;
    let next_index: number | null = null;
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") next_index = (index - 1 + tabs.length) % tabs.length;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") next_index = (index + 1) % tabs.length;
    if (event.key === "Home") next_index = 0;
    if (event.key === "End") next_index = tabs.length - 1;
    if (next_index === null) return;
    event.preventDefault();
    activate_tab(tabs[next_index]!.id, true);
  };

  return <div ref={strip_ref} style={no_drag_style} className="flex min-w-0 flex-1 items-center gap-1">
    <div ref={viewport_ref} role="tablist" aria-label={labels.rail} className="scrollbar-none min-w-0 flex-1 overflow-x-auto">
      <div ref={track_ref} role="presentation" className="flex w-max min-w-full items-center gap-1 py-1">
        {tabs.map((tab, index) => <BayBarTabItem
          key={tab.id}
          tab={tab}
          labels={labels}
          active={tab.id === active_id}
          has_others={tabs.length > 1}
          has_right={index < tabs.length - 1}
          activate={() => activate_tab(tab.id, false)}
          close={(scope) => close_tabs(tab.id, scope)}
          on_key_down={(event) => handle_key_down(event, tab.id)}
          focus_target={() => focus_target(tab.id)}
        />)}
      </div>
    </div>
    {overflow ? <Menu onOpenChange={(next_open) => { if (next_open) overview_selected.current = false; }}>
      <Menu.Trigger asChild>
        <Button size="icon" style={no_drag_style} title={labels.overview} aria-label={labels.overview}>
          <TbChevronDown aria-hidden />
        </Button>
      </Menu.Trigger>
      <Menu.Content
        align="end"
        style={no_drag_style}
        className="max-w-[min(28rem,calc(100vw-1rem))]"
        finalFocus={() => overview_selected.current ? focus_target() : true}
      >
        {tabs.map((tab) => <Menu.Item key={tab.id} is_selected={tab.id === active_id} onClick={() => {
          overview_selected.current = true;
          activate_tab(tab.id, false);
        }}>
          <Menu.RadioIndicator selected={tab.id === active_id} />
          {tab.icon ? <span aria-hidden className="flex size-3.5 shrink-0 items-center justify-center [&>svg]:size-3.5 [&>img]:size-3.5">{tab.icon}</span> : null}
          <span className="min-w-0 flex-1 whitespace-normal break-words">{tab.label}</span>
        </Menu.Item>)}
      </Menu.Content>
    </Menu> : null}
  </div>;
}
