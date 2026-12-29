/**
 * Chat Panel 的通用受控实现。
 *
 * 组件复刻消息、活动、历史和输入区的 DOM 层级；Session、审批响应、文件读取、
 * 模型选择和草稿持久化由宿主通过回调拥有。
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Archive, ArrowDown, ChevronLeft, History, LoaderCircle, MessageCircle, Plus } from "lucide-react";
import { Button } from "./button";
import { Select } from "./select";
import { SidebarItem } from "./sidebar-item";
import { ScrollArea, ScrollAreaContent, ScrollAreaScrollbar, ScrollAreaViewport } from "./scroll-area";
import { cn } from "../lib/utils";
import { ControlMessagesProvider, default_control_translate, use_control_translation } from "../lib/control-messages";
import { render_message_parts } from "./chat-parts";
import { SessionErrorRecovery } from "./session-error-recovery";
import { AgentChatMessage, AgentWorkMessage, UserMessage } from "./chat-messages";
import { WorkInput } from "./chat-input/WorkInput";
import { ActivityProvider } from "./agent-activity";
import { ChatComposerStatus, message_pending_interactions } from "./chat-status";
import type { ChatComposerStatusProps } from "./chat-status";
import type { JSONContent } from "@tiptap/core";
import { input_messages } from "./chat-input/messages";
import { create_chat_composer, read_chat_composer_text } from "./chat-input/chatComposerCodec";
import { project_chat_composer } from "../lib/chat-document-projection";
import type { ChatHistoryProps, DowncityChatMessage, DowncityChatPanelProps, DowncityChatThread } from "../types/chat";

function format_thread_time(value: DowncityChatThread["updated_at"]): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(date);
}

/** 单条消息与列表沿用面板的正文、身份及操作插槽。 */
type MessageOptions = Pick<DowncityChatPanelProps,
  "agent" | "variant" | "show_agent_identity" | "render_message" | "render_part" | "render_message_actions" |
  "on_respond_interaction" | "render_interaction" | "on_retry_message" | "retry_message_id" | "model_retry">;

/** 整段正文优先；逐 Part 覆盖仍使用同一活动分组及错误恢复路径。 */
export function ChatMessage({ message, agent, variant = "chat", show_agent_identity, render_message, render_part, render_message_actions,
  on_respond_interaction, render_interaction, on_retry_message, retry_message_id, model_retry,
}: MessageOptions & { /** 当前正式消息。 */ message: DowncityChatMessage }) {
  const translate = use_control_translation();
  if (message.role === "system") return null;
  const can_retry = retry_message_id === message.id;
  const content = render_message?.({ message }) ?? (message.parts?.length && (message.role !== "user" || render_part)
    ? render_message_parts(message.parts, on_respond_interaction, render_interaction, message.is_streaming,
      part => <SessionErrorRecovery message_id={message.id} part={part} retry_label={translate("chat:message.retry")}
        model_retry={model_retry} retry_message={on_retry_message} can_retry={can_retry} />,
      render_part && (part => render_part(part, message)))
    : undefined);
  const actions = render_message_actions?.({ message });
  if (message.role === "user") return <UserMessage message={message} meta={actions}>{content}</UserMessage>;
  const AgentMessage = variant === "work" ? AgentWorkMessage : AgentChatMessage;
  return <AgentMessage message={message} agent={agent} actions={actions}
    show_identity={show_agent_identity} show_avatar={show_agent_identity}
    retry_message={can_retry && !message.parts?.some(part => part.type === "error") ? on_retry_message : undefined}
    can_retry={can_retry} on_respond_interaction={on_respond_interaction} render_interaction={render_interaction}>
    {content}
  </AgentMessage>;
}

/** 直接组合消息列表；宿主可在自己的 Chat 页面中使用，不需要 ChatPanel 封装。 */
export function ChatMessageList({ messages, ...options }: MessageOptions & { /** 按对话顺序排列的消息。 */ messages: DowncityChatMessage[] }) {
  return <div className="dc-chat-conversation-content">{messages.map(message => <ChatMessage key={message.id} message={message} {...options} />)}</div>;
}

type ChatComposerProps = Pick<DowncityChatPanelProps, "translate" | "status" | "input_placeholder" | "on_submit" | "on_stop" | "on_attach" | "model_options" | "model_id" | "on_model_change"> & {
  /** 输入所属的 Session，变更时重建独立草稿。 */ editor_key?: string;
  /** 唯一状态面板与队列适配器；省略时输入区仍可独立挂载。 */
  composer_status?: Omit<ChatComposerStatusProps, "on_edit" | "session_key" | "composer">;

};

/** 带 runtime 执行队列的 ChatPanel 适配：使用 WorkInput 表达排队和队列编辑。 */
export function ChatComposer({ translate, editor_key = "chat-panel", status = "ready", input_placeholder, on_submit, on_stop, on_attach, model_options = [], model_id, on_model_change, composer_status }: ChatComposerProps) {
  const [draft, set_draft] = useState(() => create_chat_composer());
  const runtime = composer_status?.runtime;
  const snapshot = composer_status?.snapshot;
  const editing_id = snapshot?.editing_queue_id;
  const editing = snapshot?.queued_inputs.find(item => item.id === editing_id);
  // 两份草稿分别接收编辑器交接时尚未发布的输入，编辑队列不会覆盖普通草稿。
  const [edit_document, set_edit_document] = useState<JSONContent>(() => editing?.input.document ?? create_chat_composer(editing?.text));
  const label = (key: string) => (translate ?? default_control_translate)(`chat:${key}`);
  const busy = status === "streaming" || status === "submitted" || status === "building-context";
  const edit_mode = editing && runtime ? {
    aria_label: label("queue.editing"), confirm_label: label("queue.confirm_edit"),
    cancel: () => runtime.finish_queue_edit(),
  } : undefined;
  return <div className="dc-chat-input-root">
    <WorkInput editor_key={editor_key} draft_scope={editing_id} edit_mode={edit_mode}
      draft_content={edit_mode ? edit_document : draft} update_draft={edit_mode ? set_edit_document : set_draft}
      clear_on_submit={edit_mode ? false : "success"} busy={!edit_mode && busy} spellcheck_enabled={false}
      has_pending_queue={Boolean(snapshot?.queued_inputs.length || snapshot?.queue_paused)}
      placeholder={input_placeholder ?? "Message…"} submit_disabled={!edit_mode && !on_submit}
      stop_session={on_stop ? async () => { await on_stop(); } : undefined}
      attachments on_attach={on_attach}
      host={translate ? { translate: (key, values) => {
        const result = translate(`chat:${key}`, values);
        return result === `chat:${key}` ? (input_messages[key] ?? key).replace(/\{\{?(\w+)\}?\}/g, (match, name: string) => String(values?.[name] ?? match)) : result;
      } } : undefined}
      toolbar={!edit_mode && on_model_change && model_options.length > 0 ? <Select
        aria-label={label("model.model")} placeholder={label("model.select")} side="top" trigger_variant="ghost"
        options={model_options.map(({ id, label }) => ({ value: id, label }))} value={model_id ?? model_options[0]?.id}
        on_value_change={id => void on_model_change(id)} /> : null}
      render_surface={composer => <ChatComposerStatus {...composer_status} session_key={editor_key} composer={composer}
        on_edit={input => set_edit_document(input.document ?? create_chat_composer(input.text))} />}
      send_message={async (document, mode = "send") => {
        const input = { document, text: read_chat_composer_text(document), attachments: [], parts: project_chat_composer(document) };
        if (edit_mode && runtime) {
          if (runtime.get_snapshot().editing_queue_id === editing_id) runtime.finish_queue_edit(input);
          return;
        }
        if (!on_submit) throw new Error("No Session connected");
        await on_submit(input, mode);
      }} />
  </div>;
}

/** SidebarItem 将选择与行操作放在同级，分别支持键盘激活。 */
export function ChatHistory({ threads, current_thread_id, show_header = true, loading, loading_more, has_more,
  disabled, translate, on_select, on_archive, on_load_more, render_thread_actions,
}: ChatHistoryProps) {
  const inherited = use_control_translation();
  const label = (key: string) => {
    const value = (translate ?? inherited)(key);
    return value === key ? default_control_translate(key) : value;
  };
  const title = label("chat:history.title");
  const archive = label("chat:history.archive");
  return <aside className="dc-chat-history" aria-label={title}>
    {show_header ? <header className="dc-chat-history-title"><MessageCircle size={14} />{title}</header> : null}
    <ScrollArea className="dc-chat-history-scroll">
      <ScrollAreaViewport aria-label={title}>
        <ScrollAreaContent className="dc-chat-history-list" style={{ minWidth: 0 }}>
          {threads.map(thread => {
            const name = thread.title || label("chat:history.untitled");
            const time = format_thread_time(thread.updated_at);
            const actions = render_thread_actions ? render_thread_actions(thread) : on_archive ? (
              <Button size="icon" disabled={disabled} title={archive} aria-label={`${archive}: ${name}`}
                onClick={() => void on_archive(thread.id)}><Archive /></Button>
            ) : undefined;
            return <SidebarItem key={thread.id} variant="compact" title={name} current_kind="true"
              active={thread.id === current_thread_id} disabled={disabled} on_select={() => void on_select?.(thread.id)}
              title_suffix={thread.unread ? <span className="dc-chat-unread" role="img" aria-label={label("common:state.unread")} /> : undefined}
              trailing={time || undefined}
              actions={actions == null ? undefined : <span className="inline-flex" inert={disabled}>{actions}</span>} />;
          })}
          {loading || (!threads.length && !has_more) ? <div className="dc-chat-history-state" role="status">
            {loading ? <><LoaderCircle className="animate-spin" size={12} />{label("common:state.loading")}</> : label("chat:history.empty")}
          </div> : null}
          {has_more ? <Button size="compact" className="w-full" disabled={disabled || loading || loading_more || !on_load_more}
            aria-busy={loading_more} onClick={() => void on_load_more?.()}>
            {loading_more ? <><LoaderCircle className="animate-spin" />{label("common:state.loading")}</> : label("chat:history.load_more")}
          </Button> : null}
        </ScrollAreaContent>
      </ScrollAreaViewport>
      <ScrollAreaScrollbar orientation="vertical" />
    </ScrollArea>
  </aside>;
}

/** 组合顶部栏、对话滚动区、消息和输入区的通用 Chat Panel。 */
export function ChatPanel({
  className, runtime, translate, agent, variant, thread, threads = [], messages: provided_messages = [],
  initial_scroll_top, on_scroll_top_change,
  status: provided_status = "ready", history_open = false, history_loading, has_more_threads, title, show_header = true,
  on_load_earlier, earlier_loading, earlier_label = "Earlier messages", earlier_loading_label = "Loading…",
  earlier_error, empty_title = "开始一段新对话", empty_description = "输入消息，与 Agent 开始交流。", input_placeholder,
  model_options: provided_model_options, model_id: provided_model_id, on_model_change, on_submit, on_stop,
  on_respond_interaction, render_interaction, on_attach, on_create_thread,
  on_select_thread, on_archive_thread, on_load_more_threads,
  render_message, render_part, render_message_actions, show_agent_identity, render_empty, render_composer,
  render_header_actions, render_footer, on_retry_message, retry_message_id,
  activity_host, status_panel, model_retry, ...props
}: DowncityChatPanelProps) {
  const runtime_snapshot = useSyncExternalStore(useMemo(() => runtime ? (listener: () => void) => runtime.subscribe(listener) : () => () => {}, [runtime]), () => runtime?.get_snapshot() ?? null, () => runtime?.get_snapshot() ?? null);
  const messages = runtime_snapshot?.messages ?? provided_messages;
  const status = runtime_snapshot?.status ?? provided_status;
  const model_options = runtime_snapshot?.model_options ?? provided_model_options;
  const model_id = runtime_snapshot?.model_id ?? provided_model_id;
  const [show_history, set_show_history] = useState(history_open);
  const conversation_ref = useRef<HTMLDivElement>(null);
  const [is_at_bottom, set_is_at_bottom] = useState(initial_scroll_top == null);
  const pending_scroll = useRef(initial_scroll_top);
  useEffect(() => set_show_history(history_open), [history_open]);
  const history_anchor = useRef<{ /** Visible canonical row retained across a history request. */ element: HTMLElement; /** Row's viewport position before loading. */ top: number; /** Message array before the request, used to wait for a canonical update. */ messages: DowncityChatMessage[] } | undefined>(undefined);
  const scroll_snapshot = useRef({ first_id: messages[0]?.id, last_id: messages.at(-1)?.id, count: 0, height: 0, top: 0 });
  useLayoutEffect(() => {
    const element = conversation_ref.current;
    if (!element) return;
    const previous = scroll_snapshot.current;
    const prepended = previous.count > 0 && messages.length > previous.count && previous.first_id !== messages[0]?.id && previous.last_id === messages.at(-1)?.id;
    const anchor = history_anchor.current;
    if (pending_scroll.current != null && messages.length) {
      element.scrollTop = pending_scroll.current;
      pending_scroll.current = undefined;
      set_is_at_bottom(element.scrollHeight - element.scrollTop - element.clientHeight < 24);
    } else if (anchor && anchor.messages !== messages) {
      if (anchor.element.isConnected) element.scrollTop += anchor.element.getBoundingClientRect().top - anchor.top;
    } else if (prepended) element.scrollTop = previous.top + element.scrollHeight - previous.height;
    else if (is_at_bottom && !anchor) element.scrollTop = element.scrollHeight;
    scroll_snapshot.current = { first_id: messages[0]?.id, last_id: messages.at(-1)?.id, count: messages.length, height: element.scrollHeight, top: element.scrollTop };
  }, [messages, is_at_bottom, earlier_loading, on_load_earlier, show_history]);
  const visible_messages = useMemo(() => messages.filter((message: DowncityChatMessage) => message.role !== "system"), [messages]);
  const translate_controls = useMemo(() => translate ? (key: string, values?: Record<string, string | number>) => {
    const result = translate(key, values);
    return result === key ? default_control_translate(key, values) : result;
  } : undefined, [translate]);
  const label = translate_controls ?? default_control_translate;
  const editor_key = runtime_snapshot?.session_id ?? thread?.id ?? "chat-panel";
  const respond: DowncityChatPanelProps["on_respond_interaction"] = runtime
    ? (id, response) => runtime.respond_interaction(id, response) : on_respond_interaction;
  const load_earlier = () => {
    const scroll_area = conversation_ref.current;
    const top = scroll_area?.getBoundingClientRect().top ?? 0;
    const row = [...(scroll_area?.querySelectorAll<HTMLElement>("article") ?? [])].find(item => item.getBoundingClientRect().bottom > top);
    if (row) history_anchor.current = { element: row, top: row.getBoundingClientRect().top, messages };
    const request_anchor = history_anchor.current;
    void Promise.resolve().then(on_load_earlier).catch(() => {}).finally(() => {
      // Wait for both the runtime prepend and host loading/control updates to commit.
      requestAnimationFrame(() => requestAnimationFrame(() => { if (history_anchor.current === request_anchor) history_anchor.current = undefined; }));
    });
  };
  return <ControlMessagesProvider translate={translate_controls}><ActivityProvider host={activity_host}>
    <div className={cn("dc-chat-panel", className)} {...props}>
      {show_header ? <header className="dc-chat-header">
        {on_select_thread || threads.length ? <Button size="icon" onClick={() => set_show_history(value => !value)}
          title={label("chat:history.title")} aria-expanded={show_history}>{show_history ? <ChevronLeft /> : <History />}</Button> : null}
        <div className="dc-chat-header-title">
          <span>{title ?? thread?.title ?? label("chat:conversation.new")}</span>
          {thread?.updated_at ? <small>{format_thread_time(thread.updated_at)}</small> : null}
        </div>
        <div className="dc-chat-header-drag" />
        {on_create_thread ? <Button size="icon" onClick={() => void on_create_thread()} title={label("chat:conversation.new")}><Plus /></Button> : null}
        {render_header_actions?.()}
      </header> : null}
      {show_history ? <ChatHistory threads={threads} current_thread_id={thread?.id} loading={history_loading} has_more={has_more_threads}
        on_select={thread_id => { set_show_history(false); return on_select_thread?.(thread_id); }}
        on_archive={on_archive_thread} on_load_more={on_load_more_threads} /> : <div className="dc-chat-body">
        <ScrollArea className="dc-chat-scroll">
          <ScrollAreaViewport className="dc-chat-conversation" render={<div ref={conversation_ref} />} role="log"
            style={{ overflowX: "hidden" }} onScroll={({ currentTarget: target }) => {
            scroll_snapshot.current.top = target.scrollTop;
            scroll_snapshot.current.height = target.scrollHeight;
            const at_bottom = target.scrollHeight - target.scrollTop - target.clientHeight < 24;
            set_is_at_bottom(at_bottom);
            on_scroll_top_change?.(at_bottom ? undefined : target.scrollTop);
          }}>
            <ScrollAreaContent className="dc-chat-conversation-content" style={{ minWidth: 0 }}
              data-agent-identity={show_agent_identity === false ? "hidden" : undefined}>
              {on_load_earlier || earlier_loading || earlier_error ? <div className="dc-chat-earlier">
                {on_load_earlier ? <Button size="compact" disabled={earlier_loading} onClick={load_earlier}>
                  {earlier_loading ? <LoaderCircle className="animate-spin" size={12} /> : null}
                  {earlier_loading ? earlier_loading_label : earlier_label}
                </Button> : null}
                {earlier_error ? <p role="alert">{earlier_error}</p> : null}
              </div> : null}
              {visible_messages.length ? visible_messages.map(message => <ChatMessage key={message.id} message={message}
                agent={agent} variant={variant} show_agent_identity={show_agent_identity} render_message={render_message} render_part={render_part}
                render_message_actions={render_message_actions} render_interaction={render_interaction} on_respond_interaction={respond}
                retry_message_id={runtime_snapshot?.retry_message_id ?? retry_message_id}
                on_retry_message={runtime ? id => runtime.retry(id) : on_retry_message}
                model_retry={runtime_snapshot?.session_runtime?.model_retry ?? model_retry} />)
                : render_empty ? render_empty() : <div className="dc-chat-empty"><MessageCircle /><h2>{empty_title}</h2><p>{empty_description}</p></div>}
              {render_composer && runtime_snapshot?.error ? <p role="alert" className="dc-chat-error-text text-xs">{runtime_snapshot.error}</p> : null}
              {render_footer?.()}
            </ScrollAreaContent>
          </ScrollAreaViewport>
          <ScrollAreaScrollbar orientation="vertical" />
          {!is_at_bottom ? <Button size="icon" variant="outline" shape="pill" className="dc-chat-scroll-button" aria-label="Scroll to latest message"
            onClick={() => conversation_ref.current?.scrollTo({ top: conversation_ref.current.scrollHeight, behavior: "smooth" })}><ArrowDown /></Button> : null}
        </ScrollArea>
        {render_composer ? <div className="dc-chat-input-root">{render_composer()}</div> : <ChatComposer
          translate={translate_controls} key={editor_key} editor_key={editor_key} status={status} input_placeholder={input_placeholder}
          model_options={model_options} model_id={model_id} on_attach={on_attach}
          on_model_change={on_model_change ? async next_model_id => { await on_model_change(next_model_id); runtime?.set_model(next_model_id); } : undefined}
          on_submit={runtime ? (input, mode) => runtime.submit(input, mode) : on_submit}
          on_stop={runtime ? () => runtime.stop() : on_stop}
          composer_status={{ runtime, snapshot: runtime_snapshot ?? undefined, status_panel, interactions: message_pending_interactions(messages), respond }} />}
      </div>}
    </div>
  </ActivityProvider></ControlMessagesProvider>;
}
