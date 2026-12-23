/** 通用富文本输入：持有文档、引用、附件与草稿生命周期，供 Chat / Work 组合提交策略。 */

import { use_surface } from "../surface-provider";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { JSONContent } from "@tiptap/core";
import { flushSync } from "react-dom";
import { begin_submission_lock, use_submission_lock } from "./submission_lock";
import { schedule_composer_focus } from "./composer_focus";
import { Fragment, Slice } from "@tiptap/pm/model";
import { EditorState, Selection } from "@tiptap/pm/state";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { TbArrowsDiagonal, TbArrowsDiagonalMinimize2 } from "react-icons/tb";
import { TbArrowUp, TbLoader2, TbPaperclip, TbSquare } from "./input-icons";
import { AttachmentAction } from "./input-controls";
import { ComposerButton } from "./ComposerButton";
import { ComposerMentionMenu } from "./ComposerMentionMenu";
import { ComposerCaretMenu } from "./ComposerCaretMenu";
import type { ChatInputSubmitMode } from "../../types/chat-input";
import type { ChatSlashCommand } from "../../types/chat-input";
import type { ChatInputMember, ChatInputWorkspaceFile } from "../../types/chat-input";
import type { PromptInputProps, PromptInputSurfaceSlots } from "../../types/chat-input";
import { apply_code_fence, insert_content_outside_code, read_file_as_data_url, retain_composer_query, type ComposerQuery, type PendingDraftSync } from "./prompt_editor_helpers";
import { create_chat_composer_extensions } from "./chatComposerExtensions";
import { ChatSlashMenu } from "./ChatSlashMenu";
import { is_chat_composer_empty, is_chat_composer_node_empty } from "./chatComposerCodec";
import { parse_fenced_paste } from "./chatComposerCodeFence";
import { create_chat_composer } from "./chatComposerCodec";
import { local_file_reference_node } from "./local_file_reference";

import { should_restore_editor_draft } from "./draftSync";
import { is_current_editor_async_target, type EditorAsyncTarget } from "./editor_async_target";
import { is_plain_enter, resolve_chat_composer_enter_action } from "./chatComposerKeymap";
import { assert_text_composer } from "./agentMentions";
import { ChatInputHostProvider, use_chat_input_host } from "./host";

const empty_chat_content = create_chat_composer();

/** 用户停止输入后同步草稿到领域 store 的等待时间。 */
const draft_sync_delay_ms = 300;

/** 普通粘贴超过此字符数时，将完整原文作为文本附件加入草稿。 */
const pasted_text_attachment_threshold = 10_000;

/** 普通粘贴达到此换行数时，将完整原文作为文本附件加入草稿。 */
const pasted_text_attachment_newline_threshold = 20;

/** 支持结构化草稿、多媒体节点、Slash 命令和消息引用的输入表面。 */
const PromptInputEditor = memo(function prompt_input_editor(props: PromptInputProps) {
  const region_surface = use_surface("Menu");
  const host = use_chat_input_host();
  const translate_chat = host.translate;
  const file_input_ref = useRef<HTMLInputElement>(null);
  const image_input_ref = useRef<HTMLInputElement>(null);
  const editor_ref = useRef<Editor | null>(null);
  /** 记录当前粘贴快捷键，ClipboardEvent 本身不携带键盘修饰键。 */
  const plain_paste_ref = useRef(false);
  const syncing_ref = useRef(false);
  const submitting_ref = useRef(false);
  /** 正在提交的原始目标；旧请求完成时只能释放自己占用的提交状态。 */
  const submission_target_ref = useRef<EditorAsyncTarget | undefined>(undefined);
  const slash_query_ref = useRef<ComposerQuery | undefined>(undefined);
  const file_query_ref = useRef<ComposerQuery | undefined>(undefined);
  const member_query_ref = useRef<ComposerQuery | undefined>(undefined);
  const member_candidates_ref = useRef<ChatInputMember[]>([]);
  const file_candidates_ref = useRef<ChatInputWorkspaceFile[]>([]);
  const member_index_ref = useRef(0);
  const member_menu_ref = useRef<HTMLDivElement>(null);
  const [member_index, set_member_index] = useState(0);
  const draft_sync_timeout_ref = useRef<number | null>(null);
  const pending_draft_sync_ref = useRef<PendingDraftSync | undefined>(undefined);
  const locally_published_draft_ref = useRef<JSONContent | undefined>(undefined);
  const loaded_editor_key_ref = useRef(props.editor_key);
  const loaded_draft_scope_ref = useRef(props.draft_scope);
  /** 当前草稿的异步写入权限；layout cleanup 先撤销权限，再发布待保存草稿。 */
  const async_target_controller_ref = useRef<AbortController | undefined>(undefined);
  const applied_focus_request_ref = useRef(0);
  const props_ref = useRef(props);
  props_ref.current = props;
  const submission_locked = use_submission_lock(props.editor_key, props.draft_scope);
  const submitting = props.submission_mode !== "continuous" && submission_locked;
  const input_locked = submitting && props.clear_on_submit === "success";
  const [input_empty, set_input_empty] = useState(() => is_chat_composer_empty(props.draft_content));
  const [attachment_error, set_attachment_error] = useState("");
  const [slash_query, set_slash_query] = useState<ComposerQuery>();
  const [file_query, set_file_query] = useState<ComposerQuery>();
  const [member_query, set_member_query] = useState<ComposerQuery>();
  const [workspace_files, set_workspace_files] = useState<import("../../types/chat-input").ChatInputWorkspaceFile[]>([]);
  slash_query_ref.current = slash_query;
  file_query_ref.current = file_query;
  member_query_ref.current = member_query;
  const busy = props.busy;
  const stopping_editor_key_ref = useRef<string | undefined>(undefined);
  const [stopping_editor_key, set_stopping_editor_key] = useState<string>();
  const stopping = Boolean(props.stopping || stopping_editor_key === props.editor_key);
  /** IPC 发起后立即反馈；按输入所属会话隔离，失败时恢复操作并保留草稿。 */
  const stop_current_session = async () => {
    if (!props.stop_session || stopping || stopping_editor_key_ref.current === props.editor_key) return;
    const editor_key = props.editor_key;
    stopping_editor_key_ref.current = editor_key;
    set_stopping_editor_key(editor_key);
    try { await props.stop_session(); }
    catch (error) { if (props_ref.current.editor_key === editor_key) set_attachment_error(String(error)); }
    finally {
      if (stopping_editor_key_ref.current === editor_key) stopping_editor_key_ref.current = undefined;
      set_stopping_editor_key(current => current === editor_key ? undefined : current);
    }
  };

  /** 立即写回最后一份本地草稿，并清理等待中的计时器。 */
  const flush_pending_draft = useCallback(() => {
    if (draft_sync_timeout_ref.current !== null) window.clearTimeout(draft_sync_timeout_ref.current);
    draft_sync_timeout_ref.current = null;
    const pending_sync = pending_draft_sync_ref.current;
    pending_draft_sync_ref.current = undefined;
    if (!pending_sync) return;
    const publish = () => {
      const draft = pending_sync.document.toJSON();
      locally_published_draft_ref.current = draft;
      pending_sync.update_draft(draft);
    };
    publish();
  }, []);

  /** 放弃已由发送流程接管的本地草稿，避免迟到计时器把它重新写回。 */
  const discard_pending_draft = useCallback(() => {
    if (draft_sync_timeout_ref.current !== null) window.clearTimeout(draft_sync_timeout_ref.current);
    draft_sync_timeout_ref.current = null;
    pending_draft_sync_ref.current = undefined;
  }, []);

  /** 在输入空闲后把 Tiptap 文档同步到 composer store。 */
  const schedule_draft_sync = useCallback((current_editor: Editor) => {
    if (syncing_ref.current) return;
    const document = current_editor.state.doc;
    set_input_empty(is_chat_composer_node_empty(document));
    pending_draft_sync_ref.current = { document, update_draft: props_ref.current.update_draft };
    // 原位方案确认需要实时知道是否还有未提交调整，不能等待聊天草稿防抖。
    if (props_ref.current.task_inline) { flush_pending_draft(); return; }
    if (draft_sync_timeout_ref.current !== null) window.clearTimeout(draft_sync_timeout_ref.current);
    draft_sync_timeout_ref.current = window.setTimeout(flush_pending_draft, draft_sync_delay_ms);
  }, [flush_pending_draft]);

  /** 每次编辑事务共用一份光标上下文，相同查询不重复触发渲染。 */
  const update_queries = useCallback((current_editor: Editor) => {
    const { compact } = props_ref.current;
    const attachments = props_ref.current.attachments !== true && props_ref.current.attachments;
    const members = props_ref.current.members;
    const { $from } = current_editor.state.selection;
    let next_slash_query: ComposerQuery | undefined;
    let next_mention_query: ComposerQuery | undefined;
    // 代码块中的 / 和 @ 保留字面量语义；所有查询共享一次文本提取。
    if (current_editor.state.selection.empty && $from.parent.isTextblock && !$from.parent.type.spec.code && (!compact || attachments || members)) {
      const before_cursor = $from.parent.textBetween(0, $from.parentOffset, "\n", "\0");
      const slash_match = compact || props_ref.current.slash_commands_enabled === false ? null : before_cursor.match(/(?:^|\s)\/([^\s/]*)$/);
      const mention_match = attachments || members ? before_cursor.match(/(?:^|\s)@([^\s@]*)$/) : null;
      if (slash_match) {
        const query = slash_match[1] ?? "";
        next_slash_query = { query, from: $from.pos - query.length - 1, to: $from.pos };
      }
      if (mention_match) {
        const query = mention_match[1] ?? "";
        next_mention_query = { query, from: $from.pos - query.length - 1, to: $from.pos };
        // 文件查询优先于 Slash；Group 成员查询可与文件候选共用同一范围。
        if (attachments) next_slash_query = undefined;
      }
    }
    const next_member_query = members ? next_mention_query : undefined;
    const next_file_query = attachments ? next_mention_query : undefined;
    member_query_ref.current = next_member_query;
    file_query_ref.current = next_file_query;
    set_slash_query((current) => retain_composer_query(current, next_slash_query));
    set_file_query((current) => retain_composer_query(current, next_file_query));
    set_member_query((current) => retain_composer_query(current, next_member_query));
  }, []);

  /** 关闭全部 @ 查询，确保文件与 Agent 共用的范围不会重新露出候选面板。 */
  const dismiss_mention_menu = useCallback(() => {
    set_member_query(undefined);
    set_file_query(undefined);
    member_query_ref.current = undefined;
    file_query_ref.current = undefined;
  }, []);

  const select_group_member = useCallback((member: ChatInputMember) => {
    const current_editor = editor_ref.current;
    const query = member_query_ref.current;
    if (!current_editor?.isEditable || !query) return;
    if (props_ref.current.stable_mentions) {
      current_editor.chain().focus().deleteRange({ from: query.from, to: query.to }).insertContent([{ type: "agentMention", attrs: { agent_id: member.agent_id, name: member.name, avatar_url: member.avatar_url || "" } }, { type: "text", text: " " }]).run();
      flush_pending_draft();
    } else current_editor.chain().focus().deleteRange({ from: query.from, to: query.to }).insertContent(`@${member.name} `).run();
    set_member_query(undefined);
    member_query_ref.current = undefined;
    props_ref.current.on_select_member?.(member);
  }, [flush_pending_draft]);

  useEffect(() => {
    if (!props.attachments || props.attachments === true) {
      set_workspace_files([]);
      set_file_query(undefined);
      return;
    }
    let disposed = false;
    void props.attachments.list_files().then((files) => { if (!disposed) set_workspace_files(files); }).catch(() => { if (!disposed) set_workspace_files([]); });
    return () => { disposed = true; };
  }, [props.attachments]);

  /** 捕获异步操作发起时的目标，不在 await 后重新选择当前编辑器。 */
  const capture_async_target = useCallback((): EditorAsyncTarget | undefined => {
    const current_editor = editor_ref.current;
    const controller = async_target_controller_ref.current;
    const editor_key = props_ref.current.editor_key;
    if (!current_editor || !controller || loaded_editor_key_ref.current !== editor_key) return;
    const target = { editor: current_editor, editor_key, signal: controller.signal };
    return is_current_editor_async_target(target, current_editor, editor_key) ? target : undefined;
  }, []);

  /** 迟到的成功和失败都不能修改另一会话或已交接宿主的状态。 */
  const target_is_current = useCallback((target: EditorAsyncTarget): boolean => (
    is_current_editor_async_target(target, editor_ref.current, props_ref.current.editor_key)
  ), []);

  /** 撤销当前异步结果应用权限，为仍挂载的同一草稿开启下一轮。 */
  const renew_async_target = useCallback(() => {
    const controller = async_target_controller_ref.current;
    controller?.abort();
    if (controller) async_target_controller_ref.current = new AbortController();
  }, []);

  /** 本地选择、粘贴文件和长文本共用附件预算、草稿目标校验与插入流程。 */
  async function insert_files(files: ArrayLike<File>, dropped = false) {
    if (!props_ref.current.attachments) return;
    const target = capture_async_target();
    if (!target?.editor.isEditable) return;
    const selected_files = Array.from(files);
    const too_large = selected_files.find((file) => file.size > (props_ref.current.max_attachment_bytes ?? 20 * 1024 * 1024));
    if (too_large) return set_attachment_error(translate_chat("composer.file_too_large", { name: too_large.name }));
    set_attachment_error("");
    try {
      const nodes = await Promise.all(selected_files.map(async (file) => {
        let data_url: string | null = null;
        try {
          data_url = await read_file_as_data_url(file);
        } catch {
          if (dropped && target_is_current(target)) {
            data_url = await props_ref.current.recover_dropped_file?.(file).catch(() => null) ?? null;
          }
        }
        if (!data_url) throw new Error(translate_chat("composer.file_unreadable", { name: file.name }));
        return { type: "chatAttachment", attrs: {
          attachment_id: crypto.randomUUID(), filename: file.name, media_type: file.type || "application/octet-stream", data_url,
        } };
      }));
      if (target_is_current(target)) insert_content_outside_code(target.editor, nodes);
    } catch (reason) {
      if (target_is_current(target)) set_attachment_error(reason instanceof Error ? reason.message : String(reason));
    }
  }

  /**
   * 输入被发送流程接管后，由编辑器自己同步清空。
   *
   * 清空必须发生在这里，不能依赖 composer store 删除草稿后的回灌：草稿写入 store 有 300ms
   * 防抖，快速输入后立即发送时 store 里根本没有该键，删除不产生任何状态变化，编辑器也就收不到
   * 清空信号，输入框会留下已经发出去的内容。
   *
   * 清空时禁止派发 update，否则「清空」会被当成一次用户输入重新写回 store。
   */
  const clear_editor_after_submit = useCallback((target_editor: Editor) => {
    target_editor.commands.clearContent(false);
    // 编辑器此刻的文档就是 store 中该 Session 的文档（键不存在等同于空文档），
    // 因此记录为本地已发布草稿，避免 store 的删除动作再触发一次无意义的回灌。
    locally_published_draft_ref.current = empty_chat_content;
    set_input_empty(true);
    set_slash_query(undefined);
    set_file_query(undefined);
    set_member_query(undefined);
  }, []);

  const submit_message = useCallback(async (mode: ChatInputSubmitMode = "send") => {
    const initial_target = capture_async_target();
    const submitted_props = props_ref.current;
    if (!initial_target || submitting_ref.current || submitted_props.read_only || submitted_props.submit_disabled || (!submitted_props.edit_mode && (submitted_props.stopping || stopping_editor_key_ref.current === submitted_props.editor_key)) || ((submitted_props.compact || submitted_props.task_inline) && submitted_props.busy)) return;
    const submitted_document = initial_target.editor.state.doc;
    const input = initial_target.editor.getJSON();
    if (submitted_props.text_only) {
      try { assert_text_composer(input); }
      catch (error) { set_attachment_error(String(error)); return; }
    }
    if (is_chat_composer_empty(input)) {
      if (submitted_props.compact && submitted_props.can_confirm_empty) await submitted_props.confirm_empty?.();
      return;
    }
    // 已发送草稿不再接受此前读取中的附件；本次发送捕获更新后的独立有效目标。
    renew_async_target();
    const target = capture_async_target();
    if (!target) return;
    // 连续消息立即交出独立快照；回执及失败归宿主 outbox，不再写回编辑器。
    if (submitted_props.submission_mode === "continuous") {
      try {
        // 宿主先同步捕获消息身份和原文；编辑器交出草稿后即可继续输入。
        const sending = submitted_props.send_message(input, "send");
        discard_pending_draft();
        clear_editor_after_submit(target.editor);
        submitted_props.update_draft(empty_chat_content);
        set_attachment_error("");
        if (document.hasFocus()) target.editor.commands.focus();
        await sending;
      } catch { /* 消息级失败由宿主展示，保留用户正在编辑的新草稿。 */ }
      return;
    }
    const focus_owner = document.activeElement;
    const release_submission = begin_submission_lock(submitted_props.editor_key, submitted_props.draft_scope);
    if (!release_submission) return;
    const lock_editor = submitted_props.clear_on_submit === "success";
    submission_target_ref.current = target;
    submitting_ref.current = true;
    if (lock_editor) target.editor.setEditable(false, false);
    set_attachment_error("");
    try {
      // 发送前校验需要保留原输入；先保存尚未防抖落盘的内容。
      if (lock_editor) flush_pending_draft();
      discard_pending_draft();
      if (submitted_props.clear_on_submit === false) {
        // 草稿生成保留完整原文；交给所属场景呈现错误，不清空或依赖防抖回灌。
        await submitted_props.send_message(input, mode).catch(() => undefined);
      } else if (submitted_props.task_inline || lock_editor) {
        // 后端持久化后，同一次绘制交接编辑器与时间线；宿主未使用回调时沿用 Promise 成功契约。
        let handed_off = false;
        const handoff = (commit: () => void) => {
          if (handed_off) return;
          handed_off = true;
          flushSync(() => {
            if (target_is_current(target) && target.editor.state.doc === submitted_document) clear_editor_after_submit(target.editor);
            commit();
            release_submission();
          });
        };
        try {
          await submitted_props.send_message(input, mode, handoff);
          if (!handed_off) handoff(() => undefined);
        } catch (error) {
          if (!handed_off && target_is_current(target)) set_attachment_error(String(error));
        }
      } else {
        clear_editor_after_submit(target.editor);
        // 失败只恢复仍为空的原目标，不能覆盖用户等待期间输入的新内容。
        const cleared_document = target.editor.state.doc;
        try { await submitted_props.send_message(input, mode); }
        catch (error) {
          if (target_is_current(target)) {
            set_attachment_error(String(error));
            if (target.editor.state.doc === cleared_document) {
              target.editor.commands.setContent(input);
              schedule_draft_sync(target.editor);
              flush_pending_draft();
            }
          }
        }
      }
      // 必须先恢复可编辑，再聚焦；clear_on_submit="success" 在 finally 之前仍为 contenteditable="false"，
      // ProseMirror view.focus() 在 editable=false 时不会把 DOM 焦点交回编辑器。
      if (lock_editor && !target.editor.isDestroyed) {
        target.editor.setEditable(!props_ref.current.read_only, false);
      }
      // 不跨会话、宿主或草稿生命周期恢复焦点，也不覆盖用户主动选择的其它控件。
      if (target_is_current(target) && document.hasFocus()
        && (document.activeElement === focus_owner || target.editor.isFocused)
        && (!submitted_props.task_inline || props_ref.current.focus_request !== 0)) {
        target.editor.commands.focus();
      }
    } finally {
      if (submission_target_ref.current === target) {
        submission_target_ref.current = undefined;
        submitting_ref.current = false;
      }
      // 即使提交期间切页(inert)或切换草稿作用域，也要撤销本次加上的只读锁，避免实例永久停留在 contenteditable="false"。
      if (lock_editor && !target.editor.isDestroyed && editor_ref.current === target.editor) {
        target.editor.setEditable(!props_ref.current.read_only, false);
      }
      release_submission();
    }
  }, [capture_async_target, clear_editor_after_submit, discard_pending_draft, flush_pending_draft, renew_async_target, target_is_current, update_queries]);

  const editor = useEditor({
    immediatelyRender: false,
    extensions: create_chat_composer_extensions(props.placeholder),
    content: props.draft_content,
    editable: !props.read_only,
      editorProps: {
      attributes: { class: "chat-input-editor downcity-writing-text", "data-chat-input": "true", spellcheck: String(props.spellcheck_enabled) },
      handleDOMEvents: {
        keyup: () => { plain_paste_ref.current = false; return false; },
        blur: () => { plain_paste_ref.current = false; return false; },
      },
      handlePaste: (view, event) => {
        if (!editor_ref.current?.isEditable) return true;
        if (props_ref.current.text_only) {
          const clipboard = event.clipboardData;
          if (clipboard?.files.length || /<(img|video|audio|iframe)\b|data-downcity-reference/i.test(clipboard?.getData("text/html") ?? "")) {
            event.preventDefault(); set_attachment_error(translate_chat("composer.text_only")); return true;
          }
          // 只接收明确文本，避免富 HTML 悄悄导入附件或会话引用。
          event.preventDefault();
          const pasted_text = clipboard?.getData("text/plain") ?? "";
          const nodes = parse_fenced_paste(pasted_text) ?? create_chat_composer(pasted_text).content ?? [];
          if (view.state.selection.$from.parent.type.spec.code) view.dispatch(view.state.tr.insertText(pasted_text));
          else editor_ref.current?.commands.insertContent(nodes);
          return true;
        }
        if (plain_paste_ref.current) {
          plain_paste_ref.current = false;
          event.preventDefault();
          const text = (event.clipboardData?.getData("text/plain") ?? "").replace(/\r\n?/g, "\n");
          // 没有纯文本时直接消费事件，避免图片、引用或 HTML 回退为富文本粘贴。
          if (!text) return true;
          const { state } = view;
          const transaction = state.selection.$from.parent.type.spec.code
            ? state.tr.insertText(text)
            : state.tr.replaceSelection(new Slice(Fragment.from(text.split("\n").map((line) => (
              state.schema.nodes.paragraph.create(null, line ? state.schema.text(line) : null)
            ))), 1, 1));
          // 直接写入字面量，保留空行且不触发 Markdown 等粘贴规则。
          view.dispatch(transaction.scrollIntoView().setMeta("paste", true));
          return true;
        }
        /*
         * 代码块内交给 ProseMirror 原生行为：它对 `inCode` 上下文会把剪贴板纯文本
         * 原样插入（只把 CRLF 归一为 LF），正是写代码需要的语义。
         */
        if (view.state.selection.$from.parent.type.spec.code) return false;
        const files = event.clipboardData?.files;
        if (files?.length && props_ref.current.attachments) {
          event.preventDefault();
          void insert_files(files);
          return true;
        }
        // 独立本地文件地址保留为位置引用；不读取内容，也不进入附件上传流程。
        const has_reference_html = event.clipboardData?.getData("text/html").includes("data-downcity-reference");
        const in_inline_code = view.state.selection.$from.marks().some(mark => mark.type.name === "code");
        const file_reference = has_reference_html || in_inline_code ? undefined : local_file_reference_node(event.clipboardData?.getData("text/plain") ?? "");
        if (file_reference) {
          event.preventDefault();
          view.dispatch(view.state.tr.replaceSelectionWith(view.state.schema.nodes.chatReference.create(file_reference)).scrollIntoView().setMeta("paste", true));
          return true;
        }
        const pasted_text = event.clipboardData?.getData("text/plain") ?? "";
        // 字符按 Unicode 码点计数，CRLF 视为一次换行；附件保留完整原文。
        if (props_ref.current.attachments && !has_reference_html && !in_inline_code && (
          Array.from(pasted_text).length > pasted_text_attachment_threshold
          || (pasted_text.match(/\r\n|[\r\n]/g)?.length ?? 0) >= pasted_text_attachment_newline_threshold
        )) {
          event.preventDefault();
          void insert_files([new File([pasted_text], `pasted-text-${Date.now()}.txt`, { type: "text/plain;charset=utf-8" })]);
          return true;
        }
        // 独立网络链接后补一个不带链接标记的空格，光标落在空格之后便于继续输入。
        const pasted_url = pasted_text.trim();
        if (!has_reference_html && !in_inline_code && /^https?:\/\/\S+$/iu.test(pasted_url)) {
          let valid_url = false;
          try { valid_url = Boolean(new URL(pasted_url).hostname); } catch { /* 非法地址交回默认粘贴。 */ }
          if (valid_url) {
            event.preventDefault();
            const { state } = view;
            const link = state.schema.marks.link;
            const text_marks = state.selection.$from.marks().filter(mark => mark.type !== link);
            const content = Fragment.fromArray([
              state.schema.text(pasted_url, link.create({ href: pasted_url }).addToSet(text_marks)),
              state.schema.text(" ", text_marks),
            ]);
            const transaction = state.tr.replaceSelection(new Slice(content, 0, 0)).removeStoredMark(link);
            view.dispatch(transaction.scrollIntoView().setMeta("paste", true).setMeta("preventAutolink", true));
            return true;
          }
        }
        // 成对的围栏代码块整段恢复成 codeBlock；其余一律交回默认粘贴。
        const fenced_nodes = parse_fenced_paste(pasted_text);
        if (!fenced_nodes) return false;
        event.preventDefault();
        editor_ref.current?.chain().focus().insertContent(fenced_nodes).run();
        return true;
      },
      handleDrop: (_view, event) => {
        if (!editor_ref.current?.isEditable) return true;
        if (props_ref.current.text_only) { event.preventDefault(); set_attachment_error(translate_chat("composer.drop_unavailable")); return true; }
        const files = event.dataTransfer?.files;
        if (!files?.length || !props_ref.current.attachments) return false;
        event.preventDefault();
        void insert_files(files, true);
        return true;
      },
      handleKeyDown: (view, event) => {
        plain_paste_ref.current = !event.isComposing && !view.composing && event.keyCode !== 229
          && (event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === "v";
        if (!editor_ref.current?.isEditable) return false;
        // IME 确认输入不应选择候选或提交任务。
        if (event.isComposing || view.composing || event.keyCode === 229) return false;
        if ((member_query_ref.current || file_query_ref.current) && event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          dismiss_mention_menu();
          return true;
        }
        if (member_query_ref.current && !event.ctrlKey && !event.metaKey && !event.altKey) {
          const candidates = member_candidates_ref.current;
          const files = props_ref.current.members && props_ref.current.stable_mentions ? file_candidates_ref.current : [];
          const candidate_count = candidates.length + files.length;
          if (candidate_count && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
            event.preventDefault();
            const direction = event.key === "ArrowDown" ? 1 : -1;
            const next = (member_index_ref.current + direction + candidate_count) % candidate_count;
            member_index_ref.current = next;
            set_member_index(next);
            return true;
          }
          if (candidate_count && is_plain_enter(event)) {
            event.preventDefault();
            event.stopPropagation();
            const index = Math.min(member_index_ref.current, candidate_count - 1);
            if (index < candidates.length) select_group_member(candidates[index]);
            else void select_workspace_file(files[index - candidates.length]);
            return true;
          }
        }
        if (props_ref.current.task_inline && is_plain_enter(event)) {
          event.preventDefault();
          event.stopPropagation();
          if (!member_query_ref.current) void submit_message("send");
          return true;
        }
        if (is_plain_enter(event)) {
          if (!member_query_ref.current && props_ref.current.attachments && file_query_ref.current && file_candidates_ref.current[0]) {
            event.preventDefault();
            void select_workspace_file(file_candidates_ref.current[0]);
            return true;
          }
        }
        // 只有 Enter 策略需要文档结构，普通输入和方向键直接交给编辑器。
        if (event.key !== "Enter") return false;
        const { $from } = view.state.selection;
        const action = resolve_chat_composer_enter_action(event, view.state.doc.toJSON(), props_ref.current.multiline_enter ?? (props_ref.current.expanded && !props_ref.current.compact), {
          in_code: Boolean($from.parent.type.spec.code),
          block_text: $from.parent.isTextblock ? $from.parent.textBetween(0, $from.parentOffset, "\n", "\0") : undefined,
        });
        if (action === "native" || (action === "queue-paused" && !props_ref.current.can_queue)) return false;
        event.preventDefault();
        // 围栏动作不提交：它只把当前段落转成代码块，让用户接着写代码。
        if (action === "code-fence") {
          apply_code_fence(editor_ref.current!);
          return true;
        }
        void submit_message(action === "submit-immediately" ? "steer" : action === "queue-paused" ? "queue" : "send");
        return true;
      },
    },
    onCreate: ({ editor: current_editor }) => { editor_ref.current = current_editor; },
    onUpdate: ({ editor: current_editor }) => {
      schedule_draft_sync(current_editor);
    },
    onTransaction: ({ editor: current_editor, transaction, appendedTransactions: appended_transactions }) => {
      // 输入规则等插件可能追加文档或选区变更，仍只按事务最终状态更新一次查询。
      const changed = transaction.docChanged || transaction.selectionSet || appended_transactions.some((appended) => appended.docChanged || appended.selectionSet);
      if (changed) update_queries(current_editor);
    },
    onFocus: ({ editor: current_editor }) => { update_queries(current_editor); },
    onBlur: () => { flush_pending_draft(); dismiss_mention_menu(); },
    onDestroy: () => { flush_pending_draft(); editor_ref.current = null; },
  }, []);
  const can_stop = Boolean(props.stop_session) && (busy || stopping) && !props.compact && !props.task_inline && !props.edit_mode;
  /** 发送与停止共用入口；停止期间保留加载状态，不随继续输入切换。 */
  const show_stop = can_stop && (stopping || input_empty);
  /**
   * 本次提交是否会落到待发送队列。
   *
   * `can_queue` 参与判定：Group 聊天不走本地队列，不能让它的按钮也提示「加入队列」。
   */
  const queues_submission = Boolean(props.can_queue) && (busy || Boolean(props.has_pending_queue));

  useLayoutEffect(() => {
    if (!editor) return;
    if (loaded_draft_scope_ref.current === props.draft_scope
      && !should_restore_editor_draft(loaded_editor_key_ref.current, props.editor_key, props.draft_content, locally_published_draft_ref.current)) return;
    renew_async_target();
    discard_pending_draft();
    syncing_ref.current = true;
    try {
      editor.commands.setContent(props.draft_content);
      // 文档事务切换保留外壳，但撤销历史和插件临时状态必须隔离，不能撤销到另一份草稿。
      if (loaded_draft_scope_ref.current !== props.draft_scope) {
        editor.view.updateState(EditorState.create({
          schema: editor.schema, doc: editor.state.doc, selection: editor.state.selection, plugins: editor.state.plugins,
        }));
      }
    } finally { syncing_ref.current = false; }
    loaded_editor_key_ref.current = props.editor_key;
    loaded_draft_scope_ref.current = props.draft_scope;
    locally_published_draft_ref.current = undefined;
    set_input_empty(is_chat_composer_empty(props.draft_content));
    set_slash_query(undefined);
    set_file_query(undefined);
    set_member_query(undefined);
    set_attachment_error("");
    update_queries(editor);
  }, [discard_pending_draft, editor, props.draft_content, props.editor_key, props.draft_scope, renew_async_target, update_queries]);

  /** 新建页、目录加载及展开面板交接后，缺少负责人时立即提供 Agent 候选。 */
  useEffect(() => {
    if (editor) update_queries(editor);
  }, [editor, props.editor_key, props.members, props.read_only, update_queries]);

  /** 宿主交接先撤销迟到写入，再发布待保存草稿；新会话创建独立的权限。 */
  useLayoutEffect(() => {
    const controller = new AbortController();
    async_target_controller_ref.current = controller;
    const unregister_draft_sync = host.register_draft_sync?.(props.editor_key, flush_pending_draft);
    return () => {
      // 旧会话的请求仍可完成，但不能占用或释放新会话的提交锁。
      submission_target_ref.current = undefined;
      submitting_ref.current = false;
      controller.abort();
      async_target_controller_ref.current?.abort();
      async_target_controller_ref.current = undefined;
      unregister_draft_sync?.();
      flush_pending_draft();
    };
  }, [flush_pending_draft, props.editor_key, props.draft_scope, host.register_draft_sync]);

  /** 新建对话后把键盘焦点交给输入框；序号变化保证每次请求只聚焦一次。 */
  useEffect(() => {
    const focus_request = props.focus_request ?? 0;
    if (!editor || !(focus_request > 0 && focus_request !== applied_focus_request_ref.current)) return;
    applied_focus_request_ref.current = focus_request;
    editor.commands.focus("end");
  }, [editor, props.focus_request]);

  /**
   * 展开到面板后直接接管键盘焦点。
   *
   * 只在挂载时做一次：依赖数组保持为空，之后重渲染不再抢焦点。
   * 光标落在文末，接着上次的位置继续写。
   */
  useEffect(() => {
    if (!editor || !props_ref.current.auto_focus_on_mount) return;
    editor.commands.focus("end");
  }, [editor]);

  useEffect(() => host.subscribe_reference?.((reference) => {
    const current_editor = editor_ref.current;
    if (!current_editor?.isEditable || props_ref.current.text_only) return;
    const file_location = reference.relative_path
      ? `${reference.relative_path}${reference.line_start ? `:${reference.line_start}${reference.line_end && reference.line_end !== reference.line_start ? `-${reference.line_end}` : ""}` : ""}`
      : undefined;
    const preview_text = file_location ?? reference.text.replace(/\s+/g, " ").trim().slice(0, 80);
    current_editor.chain().focus("end").insertContent({ type: "chatReference", attrs: { ...reference, preview_text } }).run();
  }), [host.subscribe_reference]);

  useEffect(() => {
    if (!editor || props.task_inline || props.compact) return;
    return host.register_reference_target?.(props.editor_key, (reference) => {
      if (props_ref.current.text_only || editor.isDestroyed || !editor.isEditable || !editor.view.dom.isConnected) return false;
      const { doc } = editor.state;
      const node = { type: "chatReference", attrs: reference };
      // 代码块只接受纯文本；在文档末尾另起段落保留引用节点。
      const inserted = Selection.atEnd(doc).$from.parent.type.spec.code
        ? editor.chain().insertContentAt(doc.content.size, { type: "paragraph", content: [node] }).focus("end").run()
        : editor.chain().focus("end").insertContent(node).run();
      if (inserted) flush_pending_draft();
      return inserted;
    });
  }, [editor, props.editor_key, props.task_inline, props.compact, flush_pending_draft, host.register_reference_target]);

  useEffect(() => host.subscribe_mention?.((agent) => {
    if (!props_ref.current.members) return;
    const current_editor = editor_ref.current;
    if (!current_editor?.isEditable) return;
    if (props_ref.current.stable_mentions) {
      if (!props_ref.current.members?.some(member => member.agent_id === agent.agent_id)) return;
      current_editor.chain().focus("end").insertContent([{ type: "agentMention", attrs: { agent_id: agent.agent_id, name: agent.name, avatar_url: agent.avatar_url || "" } }, { type: "text", text: " " }]).run();
      flush_pending_draft();
    } else current_editor.chain().focus("end").insertContent(`@${agent.name} `).run();
    set_member_query(undefined);
  }), [host.subscribe_mention]);

  const slash_commands = useMemo(() => {
    const commands: ChatSlashCommand[] = [
      ...(!props.attachments ? [] : [
        { command_id: "attach", title: "/attach", description: translate_chat("composer.attach_file"), keywords: ["file", "attachment"], run: props.on_attach ?? (() => file_input_ref.current?.click()) },
        { command_id: "image", title: "/image", description: translate_chat("composer.attach_image"), keywords: ["photo", "image"], run: props.on_attach ?? (() => image_input_ref.current?.click()) },
      ]),
      { command_id: "clear", title: "/clear", description: translate_chat("composer.clear"), keywords: ["reset", "clear"], run: () => { renew_async_target(); editor_ref.current?.commands.clearContent(); } },
    ];
    commands.push(...(props.commands ?? []));
    const query = slash_query?.query.toLowerCase() ?? "";
    return commands.filter((command) => !query || `${command.title} ${command.keywords.join(" ")}`.toLowerCase().includes(query)).slice(0, 8);
  }, [props.attachments, props.on_attach, props.commands, renew_async_target, slash_query?.query, translate_chat]);

  const file_candidates = useMemo(() => {
    const query = file_query?.query.toLowerCase() ?? "";
    return workspace_files.filter((file) => !query || file.relative_path.toLowerCase().includes(query)).slice(0, 8);
  }, [file_query?.query, workspace_files]);

  file_candidates_ref.current = file_candidates;
  const member_candidates = useMemo(() => {
    const query = member_query?.query ?? "";
    const normalized = query.toLowerCase();
    const candidates: ChatInputMember[] = [];
    for (const member of props.members ?? []) {
      if (!query || member.agent_id.toLowerCase().includes(normalized) || member.name.toLowerCase().includes(normalized)
        || member.search_terms?.some(term => term.toLowerCase().includes(normalized)) || member.matches_query?.(query)) {
        candidates.push(member);
        if (candidates.length === 8) break;
      }
    }
    return candidates;
  }, [member_query?.query, props.members]);
  member_candidates_ref.current = member_candidates;
  useEffect(() => {
    member_index_ref.current = 0;
    set_member_index(0);
  }, [member_query?.query, member_query?.from, props.members]);
  useEffect(() => {
    member_menu_ref.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [member_index, member_query?.query]);

  const select_workspace_file = useCallback(async (file: import("../../types/chat-input").ChatInputWorkspaceFile) => {
    const attachments = props_ref.current.attachments;
    const query = file_query_ref.current;
    const target = capture_async_target();
    if (!attachments || attachments === true || !target?.editor.isEditable || !query) return;
    target.editor.chain().focus().deleteRange({ from: query.from, to: query.to }).run();
    set_file_query(undefined);
    set_member_query(undefined);
    member_query_ref.current = undefined;
    set_attachment_error("");
    try {
      const attachment = await attachments.read_file(file.relative_path);
      if (target_is_current(target)) {
        insert_content_outside_code(target.editor, { type: "chatAttachment", attrs: { attachment_id: crypto.randomUUID(), ...attachment } });
      }
    } catch (reason) {
      if (target_is_current(target)) set_attachment_error(reason instanceof Error ? reason.message : String(reason));
    }
  }, [capture_async_target, target_is_current]);

  const select_slash_command = useCallback((command: ChatSlashCommand) => {
    const current_editor = editor_ref.current;
    if (!current_editor || !slash_query) return;
    current_editor.chain().focus().deleteRange({ from: slash_query.from, to: slash_query.to }).run();
    set_slash_query(undefined);
    void command.run();
  }, [slash_query]);

  useLayoutEffect(() => {
    const next_editable = !props.read_only && !input_locked;
    if (editor && !editor.isDestroyed) editor.setEditable(next_editable, false);
  }, [editor, props.read_only, input_locked, props.editor_key, props.draft_scope]);

  const focus_input = useCallback(() => {
    if (!editor || editor.isDestroyed) return;
    return schedule_composer_focus(editor, () => props_ref.current.editor_key === props.editor_key
      && props_ref.current.draft_scope === props.draft_scope && !props_ref.current.read_only);
  }, [editor, props.editor_key, props.draft_scope]);

  const expanded = Boolean(props.expanded && !props.compact);
  const expand_action = expanded ? "composer.collapse" : "composer.expand";
  const ExpandIcon = expanded ? TbArrowsDiagonalMinimize2 : TbArrowsDiagonal;
  const content = <>
    <input ref={file_input_ref} type="file" multiple hidden accept=".png,.jpg,.jpeg,.gif,.webp,.pdf,.txt,.md,.docx,.xlsx,.pptx" onChange={(event) => { void insert_files(event.target.files ?? []); event.currentTarget.value = ""; }} />
    <input ref={image_input_ref} type="file" multiple hidden accept="image/*" onChange={(event) => { void insert_files(event.target.files ?? []); event.currentTarget.value = ""; }} />
    {attachment_error ? <div role="alert" className="dc-chat-error-text px-3 text-2xs">{attachment_error}</div> : null}
    {editor && (member_query || (file_query && file_candidates.length > 0)) ? <ComposerCaretMenu editor={editor} dismiss={dismiss_mention_menu}>
      {member_query ? <ComposerMentionMenu show_agent_id={props.stable_mentions} menu_ref={member_menu_ref} agents={member_candidates} files={props.members && props.stable_mentions ? file_candidates : []} selected_index={member_index} set_index={index => { member_index_ref.current = index; set_member_index(index); }} select_agent={select_group_member} select_file={file => void select_workspace_file(file)} /> : <div data-surface={region_surface} className="dc-menu-surface chat-composer-candidate-menu w-72 p-1">{file_candidates.map((file) => <button key={file.relative_path} type="button" className="dc-menu-item gap-2" onMouseDown={(event) => event.preventDefault()} onClick={() => void select_workspace_file(file)}><TbPaperclip className="size-3.5 shrink-0 text-current" /><span className="min-w-0 flex-1 truncate">{file.relative_path}</span></button>)}</div>}
    </ComposerCaretMenu> : slash_query ? <ChatSlashMenu commands={slash_commands} select_command={select_slash_command} /> : null}
    {/* 标准输入由可编辑节点承接留白，滚动容器只限制高度。 */}
    <div className={`chat-composer-editor max-h-60 w-full overflow-y-auto ${props.compact ? "min-h-20 px-2 py-1" : "min-h-26 flex flex-col"}`}>
      <EditorContent editor={editor} className="chat-composer-content" />
    </div>
  </>;
  const add_content = props.attachments && !props.compact && !props.text_only ? <AttachmentAction
    disabled={submitting || props.read_only} translate={translate_chat} on_attach={props.on_attach}
    pick_file={() => file_input_ref.current?.click()} pick_image={() => image_input_ref.current?.click()} /> : null;
  const toolbar = <div inert={input_locked || props.read_only} className="chat-composer-toolbar flex min-w-0 items-center gap-1">
    {!props.compact || props.task_inline ? props.toolbar : null}
  </div>;

  // 只切换提交区的操作，保留编辑器与工具栏的挂载位置。
  const render_submit_action = () => {
    if (props.edit_mode) return <>
      <ComposerButton disabled={submitting} onClick={props.edit_mode.cancel}>{translate_chat("queue.cancel")}</ComposerButton>
      <ComposerButton disabled={props.read_only || props.submit_disabled || submitting || input_empty}
        onClick={() => void submit_message("send")}>{props.edit_mode.confirm_label}</ComposerButton>
    </>;
    if (props.compact || props.task_inline) return <ComposerButton variant="primary"
      disabled={props.read_only || props.submit_disabled || busy || stopping || submitting || (input_empty && !props.can_confirm_empty)}
      onClick={() => void (input_empty ? props.confirm_empty?.() : submit_message("send"))}>
      {busy || submitting ? <TbLoader2 className="animate-spin" /> : null}{props.submit_label || "提交"}
    </ComposerButton>;
    if (show_stop) {
      const label = translate_chat(stopping ? "message.stopping" : "composer.stop");
      return <ComposerButton icon_only variant="primary" className="chat-composer-primary-action" aria-label={label} title={label}
        onClick={() => void stop_current_session()} disabled={props.read_only || stopping}>
        {stopping ? <TbLoader2 className="animate-spin" /> : <TbSquare />}
      </ComposerButton>;
    }
    return <ComposerButton icon_only variant="primary" className="chat-composer-primary-action chat-composer-send"
      aria-label={props.submit_label || translate_chat(queues_submission ? "composer.queue_message" : "composer.send_message")}
      title={props.submit_label || translate_chat(queues_submission ? "composer.queue_message_hint" : "composer.send_message")}
      disabled={props.read_only || props.submit_disabled || stopping || submitting || input_empty}
      onClick={() => void submit_message("send")}>
      {submitting || (props.read_only && busy) ? <TbLoader2 className="animate-spin" /> : <TbArrowUp />}
    </ComposerButton>;
  };
  const submit = <div className="chat-composer-submit flex shrink-0 items-center gap-1">
    {/* 使用实时编辑器判空，避免等待草稿防抖；收起入口始终可用。 */}
    {props.on_expanded_change && !props.compact && (expanded || !input_empty) ? <span className="chat-composer-expand flex">
      <ComposerButton icon_only aria-label={translate_chat(expand_action)} title={translate_chat(`${expand_action}_hint`)}
        onClick={() => props.on_expanded_change?.(!expanded)}><ExpandIcon /></ComposerButton>
    </span> : null}
    {!props.compact || props.task_inline ? props.submit_toolbar : null}
    {render_submit_action()}
  </div>;
  const slots: PromptInputSurfaceSlots = { content, add_content, toolbar, submit, error: attachment_error || undefined,
    focus_input,
    container_props: {
    role: props.edit_mode ? "group" : undefined,
    "aria-label": props.edit_mode?.aria_label,
    "data-composer-mode": props.edit_mode ? "edit" : undefined,
    "aria-busy": submitting,
    "aria-readonly": props.read_only || undefined,
    "aria-invalid": Boolean(attachment_error) || undefined,
    "data-composer-expanded": expanded || undefined,
    className: `flex min-w-0 flex-col relative flex-none ${props.compact ? "chat-composer-compact gap-2 pt-1" : "chat-composer"}`,
  } };
  // 组合方直接拥有实际外壳；正文始终在同一 React 位置，切换表面不会重建编辑器。
  if (props.render_surface) return props.render_surface(slots);
  return <div {...slots.container_props}>
    {content}
    <div className="chat-composer-actions flex items-center justify-between gap-1">
      <div className="flex min-w-0 items-center gap-1">{add_content}{toolbar}</div>
      {submit}
    </div>
  </div>;
});

/** 可复用富文本输入；宿主只持有草稿、提交与外部能力。 */
export function PromptInput(props: PromptInputProps) {
  return <ChatInputHostProvider host={props.host}><PromptInputEditor {...props} /></ChatInputHostProvider>;
}
