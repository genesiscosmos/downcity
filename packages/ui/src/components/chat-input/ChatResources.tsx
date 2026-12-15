/** 输入、队列与历史消息的行内资源；宿主只接管导航和本地文件检查。 */
import { useEffect, useState } from "react";
import { TbAlertTriangle, TbChecklist, TbCode, TbFile, TbMessage, TbMessages, TbPhoto, TbQuote, TbX } from "react-icons/tb";
import type { ChatAttachmentResource, ChatReferenceResource } from "../../types/chat-input";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import { use_chat_input_host } from "./host";
import { local_file_reference_tag, read_local_file_reference } from "./local_file_reference";
import { read_session_reference, session_reference_tag } from "./session-reference";

/** 预览与删除分别接收键盘焦点，删除时不触发预览。 */
function RemoveResource({ label, on_remove }: {
  /** 当前资源的本地化移除提示。 */ label: string;
  /** 删除当前编辑器中的原子节点。 */ on_remove(): void;
}) {
  return <button type="button" className="chat-reference-action" aria-label={label} title={label} onClick={on_remove}><TbX aria-hidden /></button>;
}

/** 图片按 MIME、Data URL 和扩展名识别；内联文件在浏览器中直接下载。 */
export function ChatAttachmentBlock({ attachment, on_remove }: {
  /** 来自草稿、队列或消息的附件快照。 */ attachment: ChatAttachmentResource;
  /** 仅可编辑节点传入移除操作。 */ on_remove?: () => void;
}) {
  const { open_attachment, translate } = use_chat_input_host();
  const { filename, media_type, url } = attachment;
  const image = /^image\//iu.test(media_type) || /^data:image\//iu.test(url) || /\.(avif|bmp|gif|heic|ico|jpe?g|png|svg|webp)$/iu.test(filename);
  const Icon = image ? TbPhoto : TbFile;
  const label = translate("attachment.open", { name: filename });
  const content = <><Icon className="chat-reference-icon" aria-hidden /><span className="chat-reference-title">{filename}</span></>;
  return <span className="chat-reference-block" data-reference-kind="attachment" title={filename}>
    {open_attachment
      ? <button type="button" className="chat-reference-label" aria-label={label} onClick={() => open_attachment(attachment)}>{content}</button>
      : <a className="chat-reference-label" aria-label={label} href={url} download={/^data:/iu.test(url) ? filename : undefined} target="_blank" rel="noreferrer">{content}</a>}
    {on_remove && <RemoveResource label={translate("composer.remove_attachment")} on_remove={on_remove} />}
  </span>;
}

/** 摘要只参与展示；打开和提交仍使用原始快照。 */
function describe_reference(reference: ChatReferenceResource, translate: (key: string) => string) {
  const local_file = reference.tag === local_file_reference_tag ? read_local_file_reference(reference.text) : undefined;
  const session = reference.tag === session_reference_tag ? read_session_reference(reference.text) : undefined;
  const task = reference.tag === "task_result";
  const file = reference.relative_path || (reference.tag === "file-reference" ? reference.text.match(/^File: (.+)$/m)?.[1] : undefined);
  const code = Boolean(file && (reference.line_start || /:\d+(?:-\d+)?$/.test(file)));
  const message = reference.tag === "reference" || Boolean(reference.message_id);
  const Icon = local_file ? TbFile : session ? TbMessages : task ? TbChecklist : code ? TbCode : file ? TbFile : message ? TbMessage : TbQuote;
  const label = translate(session ? "reference.session" : task ? "reference.task" : code ? "reference.code" : file ? "reference.file" : message ? reference.role === "user" ? "reference.user" : reference.role === "agent" ? "reference.agent" : "reference.message" : "reference.content");
  const title = task ? reference.source_title || reference.text.match(/^任务：(.+)$/m)?.[1] || label : file ? file.replace(/:\d+(?:-\d+)?$/, "").split(/[\\/]/).at(-1) || label : label;
  const body = session ? session.title.trim() || session.session_id
    : task || file ? reference.text.split(/\r?\n\r?\n/).slice(1).join("\n\n") || reference.text : reference.text;
  const summary = local_file?.filename || body.replace(/\s+/g, " ").trim() || translate("reference.view");
  const accessible_label = local_file?.file_path ?? `${title} · ${summary.slice(0, 120)}`;
  const kind = local_file ? "file" : session ? "session" : task ? "task" : code ? "code" : file ? "file" : "message";
  return { kind, Icon, local_file, accessible_label, title: session ? accessible_label : title, summary: session ? `${label} · ${summary}` : summary };
}

/** 本机位置由宿主明确启用导航。其他引用默认使用独立浮层，不撑开正文行高。 */
export function ChatReferenceBlock({ reference, on_remove }: {
  /** 历史消息不要求补齐草稿元数据。 */ reference: ChatReferenceResource;
  /** 仅可编辑节点传入移除操作。 */ on_remove?: () => void;
}) {
  const { translate, check_local_file, open_reference } = use_chat_input_host();
  const { kind, Icon, local_file, accessible_label, title, summary } = describe_reference(reference, translate);
  const [unavailable_path, set_unavailable_path] = useState<string>();
  const [failed_text, set_failed_text] = useState<string>();
  const path = local_file?.file_path;
  useEffect(() => {
    if (!path || !check_local_file) return;
    const controller = new AbortController();
    void check_local_file(path, controller.signal).catch(() => false).then(available => {
      if (!controller.signal.aborted) set_unavailable_path(available ? undefined : path);
    });
    return () => controller.abort();
  }, [path, check_local_file]);
  const unavailable = path && path === unavailable_path;
  const error = unavailable ? translate("reference.file_unavailable") : failed_text === reference.text ? translate("reference.open_failed") : undefined;
  const ResourceIcon = unavailable ? TbAlertTriangle : Icon;
  const content = <><ResourceIcon className="chat-reference-icon" aria-hidden /><span className="chat-reference-title">{summary}</span></>;
  const link = local_file && check_local_file ? local_file.file_url : undefined;
  const label = error ? `${accessible_label}\n${error}` : accessible_label;
  const open = async () => {
    set_failed_text(undefined);
    try { await open_reference?.(reference, title); }
    catch { set_failed_text(reference.text); }
  };
  return <span className="chat-reference-block" data-reference-kind={kind} data-markdown-document-url={link} title={label}>
    {link ? <a className="chat-reference-label" href={link} aria-label={label}>{content}</a>
      : open_reference ? <button type="button" className="chat-reference-label" aria-label={label} onClick={open}>{content}</button>
      : <Popover>
          <PopoverTrigger className="chat-reference-label" aria-label={label}>{content}</PopoverTrigger>
          <PopoverContent className="max-w-sm"><div className="dc-container-section dc-container-scroll max-h-64 whitespace-pre-wrap break-words p-2 text-xs">{path ?? reference.text}</div></PopoverContent>
        </Popover>}
    {error && <span role="status" className="sr-only">{error}</span>}
    {on_remove && <RemoveResource label={translate("composer.remove_reference")} on_remove={on_remove} />}
  </span>;
}
