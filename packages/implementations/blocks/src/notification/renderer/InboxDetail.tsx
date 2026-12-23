/** 收件箱事项标签：表单状态、提交和关闭保护按实例隔离，只在可见时确认阅读。 */
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import type { BlockViewComponentProps } from "@downcity/city/block/react";
import type { RespondSessionInteractionInput } from "@downcity/type";
import type { InboxEntry } from "../types/Inbox.js";
import type { NotificationRendererOptions } from "../types/NotificationRenderer.js";
import { InboxResponse, type InboxStore } from "./InboxStore.js";
import { open_inbox_entry } from "./InboxContext.js";
import { full_time, has_private_questions } from "./InboxEntries.js";
import { InboxIcon } from "./InboxIcon.js";
import { InboxAvatar } from "./InboxAvatar.js";
import { InboxAttention } from "./InboxAttention.js";

/**
 * 单项详情按稳定来源挂载，刷新和切换标签保留表单草稿。
 * 私密交互只经宿主专用提交入口传递，不进入共享快照或标签输入。
 */
export function InboxEntryDetail({ entry, current, store, options, props, next, unavailable }: {
  /** 来源暂时不可达时不将缺失请求误判为已解决。 */ unavailable: boolean;
  /** 稳定选择项；请求失效后也可继续说明原因。 */ entry: InboxEntry;
  /** 最新列表中仍存在的原项，缺失表示已在其他入口处理。 */ current?: InboxEntry;
  /** 公开快照刷新和已读操作。 */ store: InboxStore;
  /** 复用的宿主表单与导航。 */ options: NotificationRendererOptions;
  /** 当前标签的可见性、关闭保护与提交接口。 */ props: BlockViewComponentProps;
  /** 用户主动打开的下一项。 */ next?: InboxEntry;
}) {
  const { Page, Markdown, Button, Inline } = props.ui.components;
  const title_id = useId();
  const [error, set_error] = useState("");
  const [opening, set_opening] = useState(false);
  const [read_error, set_read_error] = useState(false);
  const reading = useRef(new Set<string>());
  const read_attempts = useRef(new Set<string>());
  const [response] = useState(() => new InboxResponse());
  const phase = useSyncExternalStore(response.subscribe, response.get_snapshot, response.get_snapshot);
  const handled = phase === "handled";
  const busy = phase === "submitting";
  const can_read = props.visible !== false;
  useEffect(() => props.ui.register_close_guard?.(() => response.can_close(props.ui)), [response, props.ui]);
  useEffect(() => {
    const before_unload = (event: BeforeUnloadEvent) => {
      const current_phase = response.get_snapshot();
      if (current_phase !== "dirty" && current_phase !== "submitting") return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", before_unload);
    return () => window.removeEventListener("beforeunload", before_unload);
  }, [response]);
  const active = current ?? entry;
  const item = active.pending;
  const invalid = entry.view === "pending" && (!current || !item?.interaction.can_respond);
  const notification_id = active.update?.notification_id;
  const update_created_at = active.update?.created_at;
  const read = useCallback(async (retry = false) => {
    if (!can_read || document.hidden || !document.hasFocus() || !current?.unread || notification_id === undefined || update_created_at === undefined) return;
    const read_key = JSON.stringify([notification_id, update_created_at]);
    if (reading.current.has(read_key) || (!retry && read_attempts.current.has(read_key))) return;
    // 每个通知版本仅自动尝试一次；失败保留手动重试，避免刷新或焦点事件反复请求。
    read_attempts.current.add(read_key);
    reading.current.add(read_key);
    try {
      await store.mark_read(notification_id, update_created_at);
      set_read_error(false);
      props.ui.invalidate();
    } catch { set_read_error(true); }
    finally { reading.current.delete(read_key); }
  }, [can_read, current?.unread, notification_id, update_created_at, store, props.ui]);
  useEffect(() => {
    // 只有聚焦且实际展示的具体详情才已读；后台挂载不消费未读。
    if (!can_read || !current?.unread || !current.update) return;
    const read_visible = () => { void read(); };
    read_visible();
    window.addEventListener("focus", read_visible);
    document.addEventListener("visibilitychange", read_visible);
    return () => {
      window.removeEventListener("focus", read_visible);
      document.removeEventListener("visibilitychange", read_visible);
    };
  }, [can_read, current?.unread, current?.update, read]);
  const submit = async (input: RespondSessionInteractionInput, private_question = false) => {
    if (!item || invalid || handled || unavailable) throw new Error("这个请求已失效，请刷新后查看原会话。");
    if (input.interaction_id !== item.interaction.reference.interaction_id) throw new Error("交互来源不匹配");
    await response.submit(async () => {
      if (private_question || has_private_questions(item)) {
        if (!options.submit_private) throw new Error("当前宿主没有私密提交入口");
        await options.submit_private(item, input);
      } else {
        await props.block.invoke("notification.respond", { agent_id: item.agent_id,
          reference: { ...item.interaction.reference }, response: { ...input.response } });
      }
    });
    props.ui.invalidate();
  };
  const open = async () => {
    if (opening || response.get_snapshot() === "submitting") return;
    set_opening(true); set_error("");
    try {
      if (entry.pending) await options.open_interaction?.(entry.pending);
      else if (entry.update) await options.open_notification?.(entry.update);
    } catch (reason) { set_error(reason instanceof Error ? reason.message : String(reason)); }
    finally { set_opening(false); }
  };
  const availability = active.pending?.availability ?? active.update?.availability;
  const source_notice = availability === "archived" ? "来源已归档，通知摘要仍然保留。"
    : availability === "removed" ? "来源已移除，通知记录仍然保留。"
      : availability === "unknown" ? "来源身份未知或暂时不可达；已保留内容，无法确认是否可打开。" : "";
  const can_open = availability === "available" && (entry.pending ? !!options.open_interaction : !!entry.update?.target && !!options.open_notification);
  const approval = item?.interaction.interaction.request.type === "approval";
  // 列表可按任务命名，审批详情必须明确当前待授权操作。
  const detail_title = approval ? item?.interaction.interaction.request.title?.trim() || active.title : active.title;
  const source_action = can_open ? options.render_source_action
    ? options.render_source_action({ opening, disabled: opening || busy, on_click: () => void open() })
    : <Button disabled={opening || busy} title="查看来源" on_click={() => void open()}><InboxIcon kind="source" />查看来源</Button>
    : null;
  return <>
    <Page layout="detail"><article className="inbox-detail" aria-labelledby={title_id} data-inbox-content="">
    <div className="inbox-detail-content">
      <header className="inbox-detail-heading" data-approval={approval || undefined}>
        {approval ? <div className="inbox-approval-heading">
          <h1 id={title_id}>{detail_title}</h1>
          {active.agent_id && options.render_agent_tag
            ? options.render_agent_tag(active.agent_id, active.source)
            : <span className="inbox-approval-agent"><InboxAvatar entry={active} size="detail" options={options} /><span className="inbox-source" title={active.source}>{active.source}</span></span>}
          <div className="inbox-detail-actions">{source_action}</div>
        </div> : <>
        <h1 id={title_id}>{active.title}</h1>
        <div className="inbox-detail-byline">
          <InboxAvatar entry={active} size="list" options={options} />
          <div className="inbox-detail-sender">
            <div className="inbox-detail-identity">
              <span className="inbox-source" title={active.source}>{active.source}</span>
              {!handled && (item || active.update?.outcome === "failure") ? <span className="inbox-detail-status">{item && unavailable ? "暂不可响应" : invalid ? current ? "已中断" : "已结束" : <InboxAttention entry={active} options={options} presentation="status" />}</span> : null}
            </div>
            <time dateTime={new Date(active.created_at).toISOString()}>{full_time(active.created_at)}</time>
          </div>
          {source_action}
        </div>
        {entry.pending ? <details className="inbox-origin">
          <summary>来源详情</summary>
          <dl>
            <dt>Agent</dt><dd>{active.source}</dd>
            <dt>Session</dt><dd>{entry.pending.interaction.reference.session_id}</dd>
            <dt>执行</dt><dd>{entry.pending.interaction.reference.turn_id}</dd>
          </dl>
        </details> : null}
        </>}
      </header>
      <div className="inbox-detail-body downcity-writing-text">
        {source_notice ? <p className="inbox-detail-note" role="status">{source_notice}</p> : null}
        {error ? <div className="inbox-inline-error" role="alert">{error}</div> : null}
        {handled ? <div className="inbox-resolution" role="status">
          <InboxIcon kind="check" />
          <div><h2>已处理</h2><p>你的回应已送回原会话。</p>
            {next ? <Button on_click={() => open_inbox_entry(props.ui, next)}>处理下一项</Button> : null}
          </div>
        </div> : item && unavailable ? <div className="inbox-resolution" role="status">
          <InboxIcon kind="inbox" />
          <div><h2>暂时无法连接原会话</h2><p>请求状态尚未确认，请重试后继续处理。</p>
            <Button on_click={() => void store.refresh()}>重试</Button>
          </div>
        </div> : invalid ? <div className="inbox-resolution" role="status">
          <InboxIcon kind="inbox" />
          <div><h2>{current ? "原执行已不可响应" : "这个请求已结束"}</h2>
            <p>{current ? "已保留请求内容，请查看原会话了解执行状态。" : "它已在其他入口处理或随原执行取消。"}</p>
            {next ? <Button on_click={() => open_inbox_entry(props.ui, next)}>查看下一项</Button> : null}
          </div>
        </div> : item ? <div className="inbox-form" onChangeCapture={response.dirty} onInputCapture={response.dirty}>
          {options.render_interaction
            ? options.render_interaction(item, submit, { title_id, title: detail_title })
            : <p className="inbox-detail-note">请在支持交互表单的宿主中回应此请求。</p>}
        </div> : <div className="inbox-result">
          {active.update?.body?.trim() ? <Markdown text={active.update.body} /> : null}
          {read_error && current?.unread ? <div role="status" style={{ marginTop: "1rem" }}><Inline><span className="inbox-inline-error">暂未标为已读。</span><Button size="compact" on_click={() => void read(true)}>重试</Button></Inline></div> : null}
        </div>}
      </div>
    </div>
  </article></Page></>;
}
