/** Agent 的结构化文件与附件标签共用 SDK 资源展示；本机文件只使用宿主解析的地址。 */
import { useState } from "react";
import { File } from "lucide-react";
import { TbAlertTriangle, TbArrowUpRight, TbFile, TbFileText, TbPhoto, TbVideo } from "react-icons/tb";
import { AudioPlayer, is_audio_file } from "./audio-player";
import { use_control_translation } from "../lib/control-messages";
import type { AgentMessageAttachment } from "../types/chat-blocks";
import type { ChatControlTranslate } from "../types/chat-controls";

/** 普通文件只展示可打开的紧凑链接；音频使用共享播放器。 */
export function AgentFile({ url, filename, media_type }: {
  /** 已由宿主提供的文件链接；缺失时只显示名称。 */ url?: string;
  /** 展示名称，未提供时使用公共文案。 */ filename?: string;
  /** 识别音频所需的媒体类型。 */ media_type?: string;
}) {
  const translate = use_control_translation("chat");
  if (url && is_audio_file({ url, filename, media_type })) return <AudioPlayer src={url} title={filename} href={url} />;
  return <a href={url} className="agent-message-resource" target="_blank" rel="noreferrer"><File aria-hidden /><span>{filename || translate("activity.file")}</span></a>;
}

/** 协议附件的宿主预览能力。没有文件适配器时，普通本地路径只展示名称。 */
export interface AgentAttachmentProps {
  /** 已解析的附件类型、路径与可选说明。 */ file: AgentMessageAttachment;
  /** 格式异常时向用户展示的原始标签。 */ source: string;
  /** 可选的 chat 命名空间翻译函数。 */ translate?: ChatControlTranslate;
  /** 将本地路径映射为已授权的预览和导航地址，SDK 不读取文件系统。 */
  resolve_file?(path: string): {
    /** 媒体元素可以加载的受控地址。 */ src?: string;
    /** 点击卡片时使用的宿主导航链接。 */ href?: string;
  };
}

/** 预览失败保留文件信息与导航；无效附件保留可展开的原文。 */
export function AgentAttachment({ file, source, resolve_file, translate }: AgentAttachmentProps) {
  const inherited = use_control_translation("chat");
  const translate_chat = translate ?? inherited;
  const [failed_src, set_failed_src] = useState<string>();
  const path = file.path.trim();
  const invalid = !path || /[\n\r\0<>]/u.test(path) || /\[[\s\S]*\]\([\s\S]*\)/u.test(path) || /^[a-z][a-z\d+.-]*:/iu.test(path) || path.startsWith("//");
  const resolved = resolve_file && !invalid ? resolve_file(path) : undefined;
  const public_url = /^(?:https?:\/\/|blob:|data:(?:image|audio|video)\/)/iu.test(path) ? path : undefined;
  const src = resolve_file ? resolved?.src : public_url;
  const href = resolve_file ? resolved?.href : public_url;
  if (invalid && (resolve_file || !public_url)) return <div className="agent-attachment-card agent-attachment-error">
    <div role="alert" className="agent-attachment-header">
      <span className="agent-attachment-icon"><TbAlertTriangle aria-hidden /></span>
      <div className="agent-attachment-info"><p className="agent-attachment-name">{translate_chat("attachment.invalid_title")}</p><p className="agent-attachment-description">{translate_chat("attachment.invalid")}</p></div>
    </div>
    <details className="agent-attachment-details"><summary>{translate_chat("attachment.show_details")}</summary><pre>{source}</pre></details>
  </div>;

  const filename = /^(?:data|blob):/iu.test(path)
    ? file.caption || translate_chat(file.type === "document" ? "activity.file" : `attachment.${file.type}`)
    : (public_url ? path.split(/[?#]/u)[0] : path).split("/").pop() || translate_chat("activity.file");
  if (file.type === "audio" || file.type === "voice") {
    if (!src) return <span role="status" className="text-xs text-muted-foreground">{filename} · {translate_chat("attachment.preview_unavailable")}</span>;
    return <>
      <AudioPlayer src={src} href={href} title={filename} translate={translate_chat} />
      {file.caption && file.caption !== filename ? <span className="agent-attachment-caption">{file.caption}</span> : null}
    </>;
  }
  const extension = filename.includes(".") ? filename.split(".").pop()?.toLowerCase() : undefined;
  const media = file.type !== "document";
  const failed = src === failed_src && !!src;
  const attachment_icon = file.type === "photo" ? <TbPhoto aria-hidden />
    : file.type === "video" ? <TbVideo aria-hidden />
    : extension === "md" || extension === "txt" ? <TbFileText aria-hidden /> : <TbFile aria-hidden />;
  const type_label = file.type === "document"
    ? extension === "md" ? translate_chat("attachment.markdown") : extension ? `${extension.toUpperCase()} · ${translate_chat("activity.file")}` : translate_chat("activity.file")
    : translate_chat(`attachment.${file.type}`);

  return <figure className={`agent-attachment-card${media ? " agent-attachment-media" : ""}`}>
    {src && !failed && file.type === "photo" ? <a href={href} className="agent-attachment-preview" aria-label={translate_chat("attachment.open", { name: filename })}><img src={src} alt={file.caption || filename} onError={() => set_failed_src(src)} /></a> : null}
    {src && !failed && file.type === "video" ? <div className="agent-attachment-preview"><video controls preload="metadata" src={src} onError={() => set_failed_src(src)} /></div> : null}
    <a href={href} className="agent-attachment-header agent-attachment-link" title={public_url ? filename : path} aria-label={href ? translate_chat("attachment.open", { name: filename }) : undefined}>
      <span className="agent-attachment-icon">{attachment_icon}</span>
      <div className="agent-attachment-info"><p className="agent-attachment-name">{filename}</p><p className="agent-attachment-type">{type_label}</p></div>
      {href ? <TbArrowUpRight className="agent-attachment-open" aria-hidden /> : null}
    </a>
    {file.caption && file.caption !== filename ? <figcaption className="agent-attachment-caption">{file.caption}</figcaption> : null}
    {media && (!src || failed) ? <p role="status" className="agent-attachment-status">{translate_chat("attachment.preview_unavailable")}</p> : null}
  </figure>;
}
