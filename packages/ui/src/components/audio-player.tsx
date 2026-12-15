"use client";

/** 消息和文件预览共享的音频控件。媒体元素持有播放状态，SDK 只负责呈现与操作。 */
import { createContext, useContext, useEffect, useId, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { use_control_translation } from "../lib/control-messages";
import { use_audio_waveform } from "../lib/audio-waveform";
import { MediaController, type MediaControls } from "../lib/media-controller";
import { Button } from "./button";
import { Slider } from "./slider";

export interface AudioPlayerProps {
  /** 浏览器可读取的媒体 URL。本地路径由宿主先转换为授权地址。 */
  src: string;
  /** 展示样式。省略时继承消息表面，独立使用时为标准播放器。 */
  variant?: "standard" | "waveform";
  /** 文件名或易读标题。波形只将它用于辅助技术。 */
  title?: string;
  /** 标准播放器标题链接，指向宿主允许打开的原文件。 */
  href?: string;
  /** 宿主 chat 命名空间翻译；省略时继承 SDK 的语言设置。 */
  translate?(key: string): string;
}

export const AudioSurface = createContext<NonNullable<AudioPlayerProps["variant"]>>("standard");
/** 应用显式持有控制器；未提供时，独立预览共享临时播放引擎。 */
export const MediaContext = createContext<MediaControls | null>(null);
const preview_controller = new MediaController();
let preview_count = 0;

/** 文件预览、结构化消息及用户附件统一使用 MIME 优先的分类规则。 */
export function is_audio_file(file: {
  /** 宿主或上传方给出的 MIME 类型。 */ media_type?: string;
  /** MIME 缺失或为通用二进制时根据文件名判断。 */ filename?: string;
  /** 缺少文件名时使用不含查询参数的 URL。 */ url?: string;
}) {
  const mime = file.media_type?.split(";")[0].trim().toLowerCase();
  if (mime && mime !== "application/octet-stream") return mime.startsWith("audio/");
  return /^data:audio\//i.test(file.url ?? "") || /\.(mp3|wav|ogg|oga|opus|m4a|aac|flac)$/i.test(file.filename || file.url?.split(/[?#]/)[0] || "");
}

function clock(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

/** 切换 URL 时同时清理播放、错误和波形，不沿用上一首的进度。 */
export function AudioPlayer(props: AudioPlayerProps) {
  const surface = useContext(AudioSurface);
  return <AudioTrack key={props.src} {...props} variant={props.variant ?? surface} />;
}

function AudioTrack({ src, variant, title, href, translate: local_translate }: AudioPlayerProps) {
  const inherited_translate = use_control_translation("chat");
  const translate = local_translate ?? inherited_translate;
  const host = useContext(MediaContext);
  const controller = host ?? preview_controller;
  const track_ref = useRef<HTMLSpanElement>(null);
  const wave_id = useId();
  const [metadata, set_metadata] = useState(0);
  const [load_failed, set_load_failed] = useState(false);
  const compact = variant === "waveform";
  // 只有活动曲目订阅高频时间更新；其他消息只关心续播位置。
  const active = useSyncExternalStore(controller.subscribe, () => {
    const snapshot = controller.get_snapshot();
    return snapshot.track?.src === src ? snapshot : null;
  }, () => null);
  const position = useSyncExternalStore(controller.subscribe, () => controller.position(src), () => 0);
  const duration = active?.duration || metadata;
  const playing = active?.state === "playing" || active?.state === "loading";
  const failed = active ? active.state === "error" : load_failed;
  const peaks = use_audio_waveform(track_ref, src, compact && duration > 0 && duration <= 900);
  const name = title?.replace(/\.[a-z0-9]{2,5}$/i, "") || translate("audio.title");

  useEffect(() => {
    if (host) return;
    preview_count++;
    return () => { if (--preview_count === 0) preview_controller.stop(); };
  }, [host]);

  // 进度只跟随真实音频时钟，不对拖动、缓冲或跳转做补间。停止或离开视口时释放帧回调。
  const advancing = active?.state === "playing" && duration > 0;
  useEffect(() => {
    const timeline = track_ref.current;
    if (!advancing || !timeline) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let visible = false;
    function paint() {
      const ratio = Math.min(1, controller.playback_time(src) / duration);
      timeline?.style.setProperty("--audio-clock", `${ratio * 100}%`);
      frame = requestAnimationFrame(paint);
    }
    function sync() {
      cancelAnimationFrame(frame);
      if (visible && !reduced.matches) paint();
      else timeline?.style.removeProperty("--audio-clock");
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    observer.observe(timeline);
    reduced.addEventListener("change", sync);
    return () => {
      observer.disconnect();
      reduced.removeEventListener("change", sync);
      cancelAnimationFrame(frame);
      timeline.style.removeProperty("--audio-clock");
    };
  }, [advancing, controller, duration, src]);

  function toggle_playback() {
    if (playing) return controller.pause();
    set_load_failed(false);
    void controller.play({ src, title: name, href }).catch(() => { /* 当前曲目的错误由控制器发布。 */ });
  }

  const progress = duration ? Math.min(position / duration, 1) : 0;
  const timeline = <span className="dc-audio-timeline" ref={track_ref} data-peaks={peaks.length > 0 || undefined}
    style={{ "--audio-position": `${progress * 100}%` } as CSSProperties}>
    {peaks.length > 0 && <svg aria-hidden="true" viewBox={`0 0 ${peaks.length * 4} 32`} preserveAspectRatio="none">
      <defs><g id={wave_id}>
        {peaks.map((level, index) => {
          const height = 3 + 28 * level;
          return <rect key={index} x={index * 4} y={(32 - height) / 2} width="2.4" height={height} rx="1.2" />;
        })}
      </g></defs>
      <use href={`#${wave_id}`} opacity="0.26" />
      <use href={`#${wave_id}`} className="dc-audio-wave-played" />
    </svg>}
    <Slider aria-label={translate("audio.seek")} min={0} max={duration || 1} step={0.1} largeStep={5}
      disabled={!duration || failed || active?.state === "loading"} value={Math.min(position, duration)} onValueChange={value => {
        if (duration && typeof value === "number") controller.seek(value, src);
      }} />
  </span>;
  const total = duration ? clock(duration) : "–:––";
  const label = href ? <a className="dc-audio-title" href={href} title={title} target="_blank" rel="noreferrer">{name}</a> : <span className="dc-audio-title" title={title}>{name}</span>;
  return <span className="dc-audio" data-variant={variant} data-surface={compact ? undefined : "subtle"} role="group" aria-label={name} dir="ltr">
    {!active && <audio src={src} preload="metadata" hidden
      onDurationChange={({ currentTarget }) => set_metadata(Number.isFinite(currentTarget.duration) ? currentTarget.duration : 0)}
      onError={() => set_load_failed(true)} />}
    <Button type="button" variant="primary" size="icon-lg" shape="pill" className="dc-audio-play"
      aria-label={translate(playing ? "audio.pause" : failed ? "audio.retry" : "audio.play")} onClick={toggle_playback}>
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="currentColor" data-playing={playing || undefined}>
        <path d="M4 2 L9 5 L9 11 L4 14 Z M9 5 L14 8 L14 8 L9 11 Z" />
      </svg>
    </Button>
    {failed ? <span className="dc-audio-info">{!compact && label}<span role="status">{translate("audio.failed")}</span></span>
      : compact ? <>{timeline}<span className="dc-audio-time">{playing || (position > 0 && position < duration) ? clock(position) : total}</span></>
      : <span className="dc-audio-main">
          <span className="dc-audio-info">{label}<span className="dc-audio-time">{clock(position)} <span>/ {total}</span></span></span>
          {timeline}
        </span>}
  </span>;
}
