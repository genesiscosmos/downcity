"use client";
/**
 * 状态分类可独立通过 Popover 展示，也可组合编辑器正文和操作区，在原输入位置通过底部工具栏页签切换。
 * 选择属于当前会话；每个新待处理交互可自动打开一次，分类清空后回到输入。
 * 辅助页保留宿主明暗模式，以相连的底部页签和 raised 内容面板表达状态，输入页使用 subtle 表面。
 * 编辑器、交互表单和宿主分类页持续挂载，隐藏页面退出焦点与辅助技术访问。
 * 会话或交互身份变化时释放临时输入；这里只保存已提交身份，不保存答案或私密值。
 */
import { useId, useLayoutEffect, useRef, useState } from "react";
import { TbArrowLeft, TbCreativeCommonsNd, TbHierarchy2, TbLoader2, TbMessageQuestion, TbTerminal2 } from "react-icons/tb";
import { Panel } from "../panel";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import { Button } from "../button";
import { ThemeContainer } from "../theme-container";
import { use_composer_theme } from "./use_composer_theme";
import { ControlMessagesProvider, use_control_translation as use_translation } from "../../lib/control-messages";
import type { StatusPanelProps, StatusPillLabelProps } from "../../types/status-panel";
import { PendingInteractionArea } from "./PendingInteractionArea";
import { MessageQueue } from "./MessageQueue";
import { QueuePauseButton } from "./QueuePauseButton";
import { ShellList } from "./ShellList";
import { SubSessionList } from "./SubSessionList";

/** 统一分类计数、折叠、切换与内容生命周期，避免两类状态各自占用外层布局。 */
function StatusPanelContent<Address>({ composer, composer_pages, queue, interactions, auto_expand_interactions = false, sub_sessions, shells, error }: StatusPanelProps<Address>) {
  const translate = use_translation("chat");
  const panel_id = useId();
  const navigation_ref = useRef<HTMLDivElement>(null);
  const composer_ref = useRef<HTMLDivElement>(null);
  const input_action_ref = useRef<HTMLDivElement>(null);
  const host_theme = use_composer_theme(composer_ref, Boolean(composer));
  const [selected_tab, set_selected_tab] = useState("");
  const [input_focus_request, request_input_focus] = useState(0);
  const handled_input_focus = useRef(0);
  const owns_focus = useRef(false);
  // DOM 隐藏或移除会把 activeElement 置为 body，且不一定派发 blur；保留最近一次用户焦点归属。
  useLayoutEffect(() => {
    const root = composer_ref.current;
    if (!composer || !root) return;
    const owner_document = root.ownerDocument;
    const track_focus_owner = (event: Event) => { owns_focus.current = event.target instanceof Node && root.contains(event.target); };
    owner_document.addEventListener("focusin", track_focus_owner, true);
    owner_document.addEventListener("pointerdown", track_focus_owner, true);
    return () => {
      owner_document.removeEventListener("focusin", track_focus_owner, true);
      owner_document.removeEventListener("pointerdown", track_focus_owner, true);
    };
  }, [Boolean(composer)]);
  const seen_interaction_keys = useRef(new Set<string>());
  const [submitted_keys, set_submitted_keys] = useState<ReadonlySet<string>>(() => new Set());
  const pending = interactions?.items.filter((item) => item.part.status === "pending"
    && !submitted_keys.has(item.key ?? item.part.interaction_id)) ?? [];
  const queue_count = queue?.queued_messages.length ?? 0;
  const interaction_count = pending.length;
  // 按身份而非数量检测新交互，覆盖等量替换；已见身份保留到当前会话卸载。
  useLayoutEffect(() => {
    if (!auto_expand_interactions) return;
    let has_new_interaction = false;
    for (const item of pending) {
      const key = item.key ?? item.part.interaction_id;
      if (seen_interaction_keys.current.has(key)) continue;
      seen_interaction_keys.current.add(key);
      has_new_interaction = true;
    }
    if (!has_new_interaction) return;
    set_selected_tab("interaction");
  }, [auto_expand_interactions, pending]);
  const sub_session_count = sub_sessions?.items.length ?? 0;
  const has_running_sub_session = sub_sessions?.items.some((item) => item.status === "working") ?? false;
  const active_shells = shells?.items.filter(item => item.status === "starting" || item.status === "running") ?? [];
  const shell_count = active_shells.length;
  const counts = { queue: queue_count, interaction: interaction_count, sub_sessions: sub_session_count, shells: shell_count };
  // 宿主页仅进入组合输入区；保留标识和重复项不能覆盖内置分类或彼此。
  const used_ids = new Set(["", "input", ...Object.keys(counts)]);
  const host_pages = composer ? (composer_pages ?? []).filter(page => {
    if (!page.id.trim() || used_ids.has(page.id)) return false;
    used_ids.add(page.id);
    return true;
  }) : [];
  const available_tabs = new Set([
    ...Object.entries(counts).filter(([, count]) => count > 0).map(([id]) => id),
    ...host_pages.map(page => page.id),
  ]);
  const active_tab = available_tabs.has(selected_tab) ? selected_tab : "";
  const has_content = available_tabs.size > 0;
  // 返回按钮激活后，在 hidden/inert 已解除时恢复所属编辑器选区。
  // 分类方向键仅移动焦点，不发起编辑器聚焦。
  const focus_input = composer?.focus_input;
  useLayoutEffect(() => {
    if (active_tab || !focus_input || input_focus_request === handled_input_focus.current) return;
    handled_input_focus.current = input_focus_request;
    return focus_input();
  }, [active_tab, focus_input, input_focus_request]);
  useLayoutEffect(() => {
    if (!selected_tab || active_tab) return;
    set_selected_tab("");
    // 仅正在操作的 composer 自动接回输入；后台实例或外部控件不失去焦点。
    if (composer && owns_focus.current) request_input_focus(current => current + 1);
  }, [active_tab, selected_tab, Boolean(composer)]);
  // 自动展开也要露出滚动区内的当前入口，只调整横向位置，不移动输入区或页面。
  useLayoutEffect(() => {
    const navigation = navigation_ref.current;
    if (!composer || !navigation) return;
    const trigger = active_tab
      ? Array.from(navigation.querySelectorAll<HTMLButtonElement>("[data-status-option]")).find(button => button.dataset.statusOption === active_tab)
      : input_action_ref.current?.querySelector<HTMLButtonElement>("button:not([hidden])");
    // 自动切换不能让焦点留在隐藏页；没有附件入口的宿主直接恢复所属编辑器。
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && composer_ref.current?.contains(focused) && focused.closest("[hidden], [inert]")) {
      if (trigger) trigger.focus({ preventScroll: true });
      else if (!active_tab) composer.focus_input();
    }
    if (!trigger) return;
    const scroller = trigger.closest<HTMLElement>(".chat-status-tab-list");
    if (!scroller) return;
    const viewport = scroller.getBoundingClientRect();
    const button = trigger.getBoundingClientRect();
    // 与键盘 scrollIntoView 共用 CSS 的弧线留白，让页签及两侧轮廓一起进入视口。
    const style = getComputedStyle(trigger);
    const left = button.left - (parseFloat(style.scrollMarginInlineStart) || 0)
      - (parseFloat(getComputedStyle(scroller).scrollPaddingInlineStart) || 0);
    const right = button.right + (parseFloat(style.scrollMarginInlineEnd) || 0);
    if (left < viewport.left) scroller.scrollLeft += left - viewport.left;
    else if (right > viewport.right) scroller.scrollLeft += right - viewport.right;
  }, [active_tab, Boolean(composer), has_content]);
  if (!has_content && !composer) return error ? <p role="alert" className="status-panel-error py-2 text-xs">{error}</p> : null;
  const options = [
    ...host_pages.map(page => ({ value: page.id, label: page.label })),
    ...(queue_count ? [{ value: "queue" as const, label: <StatusPillLabel icon={<TbCreativeCommonsNd />} label={translate("status_panel.queue")} count={queue_count} /> }] : []),
    ...(interaction_count ? [{ value: "interaction" as const, label: <StatusPillLabel icon={<TbMessageQuestion />} label={translate("status_panel.interaction")} count={interaction_count} /> }] : []),
    ...(sub_session_count ? [{ value: "sub_sessions" as const, label: <StatusPillLabel icon={has_running_sub_session ? <TbLoader2 className="animate-spin motion-reduce:animate-none" /> : <TbHierarchy2 />} label={translate("status_panel.sessions")} count={sub_session_count} /> }] : []),
    ...(shell_count ? [{ value: "shells" as const, label: <StatusPillLabel icon={<TbTerminal2 />} label={translate("status_panel.shells")} count={shell_count} /> }] : []),
  ];
  // 两种展示方式共享内容与提交状态；切换分类只隐藏页面，不卸载其中的表单。
  const pages = [
    { value: "queue", content: queue ? <MessageQueue {...queue} hide_header_title={Boolean(composer)} hide_header_actions={Boolean(composer)} edit_queued_message={(id) => {
      queue.edit_queued_message(id);
      set_selected_tab("");
    }} /> : null },
    { value: "interaction", content: interactions ? <PendingInteractionArea hide_header_title={Boolean(composer)} items={pending} respond={async (input, private_question, item) => {
      await interactions.respond(input, private_question, item);
      set_submitted_keys((current) => new Set([...current, item.key ?? item.part.interaction_id]));
    }} /> : null },
    { value: "shells", content: shells ? <ShellList {...shells} hide_header_title={Boolean(composer)} items={active_shells} on_select={shells.on_select ? (key) => {
      shells.on_select?.(key);
      set_selected_tab("");
    } : undefined} /> : null },
    { value: "sub_sessions", content: sub_sessions ? <SubSessionList {...sub_sessions} hide_header_title={Boolean(composer)} /> : null },
    ...host_pages.map(page => ({ value: page.id, content: page.content })),
  ];
  const error_message = error ? <p role="alert" className="status-panel-error px-3 pb-2 text-2xs">{error}</p> : null;
  if (composer) return <ThemeContainer {...composer.container_props}
    className={`${composer.container_props.className} chat-status-shell`}
    variant={host_theme.variant} mode={host_theme.mode}
    data-surface="subtle" data-composer-view={active_tab ? "status" : "input"}>
    <section ref={composer_ref} className="chat-status-panel chat-status-composer flex min-w-0 flex-col"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !active_tab || event.defaultPrevented) return;
        event.preventDefault();
        set_selected_tab("");
        // Escape 与返回按钮使用同一聚焦协议，在页面解除 inert 后恢复编辑器。
        request_input_focus(current => current + 1);
      }}>
      <div data-composer-body data-surface={active_tab ? "raised" : undefined} className="chat-status-body">
        <div id={`${panel_id}-input-content`} hidden={!!active_tab} inert={!!active_tab} data-composer-input>{composer.content}</div>
        {pages.map((page) => <div key={page.value} id={`${panel_id}-${encodeURIComponent(page.value)}-content`} role="region"
          aria-labelledby={`${panel_id}-${encodeURIComponent(page.value)}`} data-composer-page={page.value}
          data-composer-host-page={host_pages.some(host_page => host_page.id === page.value) || undefined}
          hidden={active_tab !== page.value} inert={active_tab !== page.value}>{page.content}</div>)}
      </div>
      {error_message}
      <div className="chat-composer-actions" data-composer-toolbar>
        <div ref={input_action_ref} className="chat-status-input-action">
          <div hidden={!!active_tab} inert={!!active_tab}>{composer.add_content}</div>
          {active_tab && <Button variant="ghost" size="icon" className="rounded-item" data-composer-return
            aria-controls={`${panel_id}-input-content`}
            aria-label={translate("status_panel.return_to_input")} title={translate("status_panel.return_to_input")}
            onClick={() => { set_selected_tab(""); request_input_focus(current => current + 1); }}>
            <TbArrowLeft aria-hidden="true" />
          </Button>}
        </div>
        <div ref={navigation_ref} hidden={!has_content} className="chat-status-navigation">
        <div role="group" aria-label={translate("status_panel.label")}
          className="chat-status-options"
          onKeyDown={(event) => {
            const direction = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
            if (!direction && event.key !== "Home" && event.key !== "End") return;
            const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-status-option]"));
            const current_index = buttons.indexOf(document.activeElement as HTMLButtonElement);
            if (current_index < 0) return;
            event.preventDefault();
            const next_index = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (current_index + direction + buttons.length) % buttons.length;
            buttons[next_index].focus({ preventScroll: true });
            buttons[next_index].scrollIntoView({ block: "nearest", inline: "nearest" });
          }}>
          <div className="chat-status-tab-list">
          {options.map((option) => <Button key={option.value} id={`${panel_id}-${encodeURIComponent(option.value)}`} variant="ghost" size="xs"
            data-status-option={option.value} aria-pressed={active_tab === option.value}
            data-surface={active_tab === option.value ? "raised" : undefined}
            aria-controls={`${panel_id}-${encodeURIComponent(option.value)}-content`}
            onClick={() => {
              set_selected_tab(active_tab === option.value ? "" : option.value);
              // 再次激活当前分类也是明确返回，和返回按钮共用提交后的选区恢复。
              if (active_tab === option.value) request_input_focus(current => current + 1);
            }}
            className="chat-status-tab text-2xs"><span aria-hidden="true" className="chat-status-tab-shape" /><span className="chat-status-tab-label">{option.label}</span></Button>)}
          </div>
        </div>
        {active_tab === "queue" && queue && <div className="chat-status-queue-action"><QueuePauseButton {...queue} /></div>}
      </div>
        <div hidden={!!active_tab} inert={!!active_tab} className="chat-status-input-tools">{composer.toolbar}</div>
        <div hidden={!!active_tab} inert={!!active_tab} className="chat-status-input-submit">{composer.submit}</div>
      </div>
    </section>
  </ThemeContainer>;
  return <section className="chat-composer-context-row chat-status-panel flex flex-none flex-col items-start pt-2" aria-label={translate("status_panel.label")}>
    <Popover open={!!active_tab} triggerId={active_tab ? `${panel_id}-${active_tab}` : null}
      onOpenChange={(open, details) => {
        set_selected_tab(open ? options.find((option) => `${panel_id}-${option.value}` === details.trigger?.id)?.value ?? "" : "");
      }}>
      <div data-surface="subtle" role="group" aria-label={translate("status_panel.label")}
        className="chat-status-surface pill-switcher status-panel-tabs relative isolate inline-flex h-auto min-h-(--ui-control-height-32) w-fit max-w-full flex-wrap items-center rounded-full p-1"
        onKeyDown={(event) => {
          const direction = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : 0;
          if (!direction && event.key !== "Home" && event.key !== "End") return;
          const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-status-option]"));
          const current_index = buttons.indexOf(document.activeElement as HTMLButtonElement);
          if (current_index < 0) return;
          event.preventDefault();
          const next_index = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (current_index + direction + buttons.length) % buttons.length;
          buttons[next_index].focus();
          set_selected_tab(options[next_index].value);
        }}>
        {options.map((option) => <PopoverTrigger key={option.value} id={`${panel_id}-${option.value}`}
          data-status-option={option.value}
          data-pill-option={option.value}
          className="relative inline-flex h-(--ui-control-height-24) min-w-0 max-w-full shrink-0 cursor-pointer items-center justify-center overflow-hidden whitespace-nowrap rounded-full px-2.5 text-2xs leading-none outline-none">
          <span data-pill-label className="inline-flex min-w-0 max-w-full">{option.label}</span>
        </PopoverTrigger>)}
      </div>
      <PopoverContent id={panel_id} side="top" align="start" sideOffset={8} keepMounted
        aria-label={translate("status_panel.label")} aria-hidden={!active_tab} inert={!active_tab}
        initialFocus={(interaction_type) => interaction_type === "keyboard"}
        className="chat-status-panel w-[32rem] max-w-[calc(100vw-1rem)] max-h-[min(70dvh,var(--available-height,100vh))]">
        <Panel.Body scroll>
          {pages.map((page) => <div key={page.value} hidden={active_tab !== page.value}>{page.content}</div>)}
          {error_message}
        </Panel.Body>
      </PopoverContent>
    </Popover>
  </section>;
}

/** 分类胶囊共用图标、名称与数量 tag；收起和展开采用相同布局。 */
function StatusPillLabel({ icon, label, count }: StatusPillLabelProps) {
  return <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
    <span aria-hidden="true" className="flex shrink-0 items-center [&_svg]:size-3.5">{icon}</span>
    <span className="min-w-0 truncate">{label}</span>
    <span className="status-panel-count shrink-0 rounded-full px-1.5 py-0.5 text-3xs font-medium leading-none tabular-nums">{count}</span>
  </span>;
}

/** 独用时接收宿主文案；组合时继承上层文案。 */
export function StatusPanel<Address>(props: StatusPanelProps<Address>) {
  return <ControlMessagesProvider translate={props.translate}><StatusPanelContent key={props.session_key} {...props} /></ControlMessagesProvider>;
}
