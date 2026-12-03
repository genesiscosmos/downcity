"use client";
/**
 * 状态分类可独立通过 Popover 展示，也可组合编辑器正文和操作区，在原输入位置通过底部 Tab 切换。
 * 选择属于当前会话；每个新待处理交互可自动打开一次，分类清空后回到输入。
 * 辅助页由整个外壳建立当前主题的深色 base 表面，输入页恢复宿主的 subtle 表面。
 * 编辑器与交互表单持续挂载，隐藏页面退出焦点与辅助技术访问。
 * 会话或交互身份变化时释放临时输入；这里只保存已提交身份，不保存答案或私密值。
 */
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { TbHierarchy2, TbListDetails, TbLoader2, TbMessageQuestion, TbTerminal2 } from "react-icons/tb";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import { Button } from "../button";
import { ThemeContainer } from "../theme-container";
import { use_composer_theme } from "./use_composer_theme";
import { ControlMessagesProvider, use_control_translation as use_translation } from "../../lib/control-messages";
import type { StatusPanelProps, StatusTab, StatusPillLabelProps } from "../../types/status-panel";
import { PendingInteractionArea } from "./PendingInteractionArea";
import { MessageQueue } from "./MessageQueue";
import { ShellList } from "./ShellList";
import { SubSessionList } from "./SubSessionList";

/** 统一分类计数、折叠、切换与内容生命周期，避免两类状态各自占用外层布局。 */
function StatusPanelContent<Address>({ composer, queue, interactions, auto_expand_interactions = false, sub_sessions, shells, error }: StatusPanelProps<Address>) {
  const translate = use_translation("chat");
  const panel_id = useId();
  const navigation_ref = useRef<HTMLDivElement>(null);
  const composer_ref = useRef<HTMLDivElement>(null);
  const host_theme = use_composer_theme(composer_ref, Boolean(composer));
  const [selected_tab, set_selected_tab] = useState<StatusTab>("");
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
  const active_tab = selected_tab && counts[selected_tab] > 0 ? selected_tab : "";
  useEffect(() => {
    if (selected_tab && !active_tab) set_selected_tab("");
  }, [active_tab, selected_tab]);
  // 自动展开也要露出滚动区内的当前入口，只调整横向位置，不移动输入区或页面。
  useLayoutEffect(() => {
    const navigation = navigation_ref.current;
    if (!composer || !navigation) return;
    const trigger = navigation.querySelector<HTMLButtonElement>(`[data-status-option="${active_tab || selected_tab}"]`)
      ?? navigation.querySelector<HTMLButtonElement>("[data-status-option]");
    if (!trigger) return;
    // 自动切换不能让焦点留在已隐藏的编辑器或表单里，保留文档选区并聚焦当前入口。
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && composer_ref.current?.contains(focused) && focused.closest("[hidden]")) trigger.focus();
    const viewport = navigation.getBoundingClientRect();
    const button = trigger.getBoundingClientRect();
    if (button.left < viewport.left) navigation.scrollLeft += button.left - viewport.left;
    else if (button.right > viewport.right) navigation.scrollLeft += button.right - viewport.right;
  }, [active_tab, Boolean(composer)]);
  const has_content = Object.values(counts).some((count) => count > 0);
  if (!has_content && !composer) return error ? <p role="alert" className="status-panel-error py-2 text-xs">{error}</p> : null;
  const options = [
    ...(queue_count ? [{ value: "queue" as const, label: <StatusPillLabel icon={<TbListDetails />} label={translate("status_panel.queue")} count={queue_count} /> }] : []),
    ...(interaction_count ? [{ value: "interaction" as const, label: <StatusPillLabel icon={<TbMessageQuestion />} label={translate("status_panel.interaction")} count={interaction_count} /> }] : []),
    ...(sub_session_count ? [{ value: "sub_sessions" as const, label: <StatusPillLabel icon={has_running_sub_session ? <TbLoader2 className="animate-spin motion-reduce:animate-none" /> : <TbHierarchy2 />} label={translate("status_panel.sessions")} count={sub_session_count} /> }] : []),
    ...(shell_count ? [{ value: "shells" as const, label: <StatusPillLabel icon={<TbTerminal2 />} label={translate("status_panel.shells")} count={shell_count} /> }] : []),
  ];
  // 两种展示方式共享内容与提交状态；切换分类只隐藏页面，不卸载其中的表单。
  const pages = [
    { value: "queue", content: queue ? <MessageQueue {...queue} edit_queued_message={(id) => {
      queue.edit_queued_message(id);
      set_selected_tab("");
    }} /> : null },
    { value: "interaction", content: interactions ? <PendingInteractionArea items={pending} respond={async (input, private_question, item) => {
      await interactions.respond(input, private_question, item);
      set_submitted_keys((current) => new Set([...current, item.key ?? item.part.interaction_id]));
    }} /> : null },
    { value: "shells", content: shells ? <ShellList {...shells} items={active_shells} on_select={shells.on_select ? (key) => {
      shells.on_select?.(key);
      set_selected_tab("");
    } : undefined} /> : null },
    { value: "sub_sessions", content: sub_sessions ? <SubSessionList {...sub_sessions} /> : null },
  ];
  const error_message = error ? <p role="alert" className="status-panel-error px-3 pb-2 text-2xs">{error}</p> : null;
  if (composer) return <ThemeContainer {...composer.container_props}
    variant={host_theme.variant} mode={active_tab ? "dark" : host_theme.mode}
    data-surface={active_tab ? "base" : "subtle"} data-composer-view={active_tab ? "status" : "input"}>
    <section ref={composer_ref} className="chat-status-panel chat-status-composer flex min-w-0 flex-col gap-2"
    onKeyDown={(event) => {
      if (event.key !== "Escape" || !active_tab || event.defaultPrevented) return;
      event.preventDefault();
      set_selected_tab("");
      navigation_ref.current?.querySelector<HTMLButtonElement>(`[data-status-option="${active_tab}"]`)?.focus();
    }}>
    <div hidden={!!active_tab} inert={!!active_tab} data-composer-input className="min-w-0">{composer.content}</div>
    {pages.map((page) => <div key={page.value} id={`${panel_id}-${page.value}-content`} role="region"
      aria-labelledby={`${panel_id}-${page.value}`} data-composer-page
      hidden={active_tab !== page.value} inert={active_tab !== page.value}
      className="min-h-20 max-h-60 min-w-0 overflow-y-auto overscroll-contain">{page.content}</div>)}
    {error_message}
    <div className="chat-composer-actions flex min-w-0 flex-none items-center gap-1 px-2 pb-1">
      <div ref={navigation_ref} role="group" aria-label={translate("status_panel.label")}
        className="flex h-6 min-w-0 flex-1 items-center gap-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        onKeyDown={(event) => {
          const direction = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
          if (!direction && event.key !== "Home" && event.key !== "End") return;
          const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-status-option]"));
          const current_index = buttons.indexOf(document.activeElement as HTMLButtonElement);
          if (current_index < 0) return;
          event.preventDefault();
          const next_index = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (current_index + direction + buttons.length) % buttons.length;
          buttons[next_index].focus();
          buttons[next_index].scrollIntoView({ block: "nearest", inline: "nearest" });
        }}>
        {options.map((option) => <Button key={option.value} id={`${panel_id}-${option.value}`} variant="ghost" size="xs"
          data-status-option={option.value} aria-pressed={active_tab === option.value}
          aria-controls={`${panel_id}-${option.value}-content`}
          onClick={() => set_selected_tab(current => current === option.value ? "" : option.value)}
          className="rounded-item px-2 text-2xs">{option.label}</Button>)}
      </div>
      <div hidden={!!active_tab} inert={!!active_tab} className="shrink-0">{composer.toolbar}</div>
      <div hidden={!!active_tab} inert={!!active_tab} className="shrink-0">{composer.submit}</div>
    </div>
    </section>
  </ThemeContainer>;
  return <section className="chat-composer-context-row chat-status-panel flex flex-none flex-col items-start pt-2" aria-label={translate("status_panel.label")}>
    <Popover open={!!active_tab} triggerId={active_tab ? `${panel_id}-${active_tab}` : null}
      onOpenChange={(open, details) => {
        set_selected_tab(open ? options.find((option) => `${panel_id}-${option.value}` === details.trigger?.id)?.value ?? "" : "");
      }}>
      <div data-surface="subtle" role="group" aria-label={translate("status_panel.label")}
        className="chat-status-surface pill-switcher status-panel-tabs relative isolate inline-flex h-auto min-h-8 w-fit max-w-full flex-wrap items-center rounded-full p-1"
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
          className="relative inline-flex h-6 min-w-0 max-w-full shrink-0 cursor-pointer items-center justify-center overflow-hidden whitespace-nowrap rounded-full px-2.5 text-2xs leading-none outline-none">
          <span data-pill-label className="inline-flex min-w-0 max-w-full">{option.label}</span>
        </PopoverTrigger>)}
      </div>
      <PopoverContent id={panel_id} side="top" align="start" sideOffset={8} keepMounted
        aria-label={translate("status_panel.label")} aria-hidden={!active_tab} inert={!active_tab}
        initialFocus={(interaction_type) => interaction_type === "keyboard"}
        className="chat-status-panel w-[32rem] max-w-[calc(100vw-1rem)] max-h-[min(70dvh,var(--available-height,100vh))] overflow-y-auto p-0">
        {pages.map((page) => <div key={page.value} hidden={active_tab !== page.value}>{page.content}</div>)}
        {error_message}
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
