/** 窗口媒体入口与队列。宿主持有控制器，收起弹层、离开页面都不影响播放。 */
import { useContext, useState, useSyncExternalStore, type ReactNode } from "react";
import { Play, Volume2, VolumeX, X } from "lucide-react";
import type { MediaControls } from "../lib/media-controller";
import { use_control_translation } from "../lib/control-messages";
import { AudioPlayer, MediaContext } from "./audio-player";
import { Popover, PopoverTrigger, PopoverContent } from "./popover";
import { Slider } from "./slider";
import { Button } from "./button";

/** 将一份播放控制器提供给所有消息、预览与全局控件。 */
export function MediaProvider({ controller, children }: {
  /** 与窗口同生命周期的播放控制器，由拥有者在窗口销毁时停止。 */ controller: MediaControls;
  /** 可以独立切换或卸载的内容和播放器入口。 */ children: ReactNode;
}) {
  return <MediaContext.Provider value={controller}>{children}</MediaContext.Provider>;
}

/** 音量只在全局媒体标题行显示，图标标识滑杆用途，不另设按钮或浮层。 */
function MediaVolume({ controller, label }: {
  /** 控制当前窗口内所有曲目的同一份音量。 */ controller: MediaControls;
  /** 供键盘和读屏用户识别滑杆的本地化名称。 */ label: string;
}) {
  const volume = useSyncExternalStore(controller.subscribe, () => {
    const state = controller.get_snapshot();
    return state.muted ? 0 : Math.round(state.volume * 100);
  }, () => 100);
  const Icon = volume ? Volume2 : VolumeX;
  return <div className="dc-media-volume">
    <Icon aria-hidden />
    <Slider aria-label={label} min={0} max={100} value={volume} onValueChange={value => {
      if (typeof value === "number") controller.set_volume(value / 100);
    }} />
  </div>;
}

/** 入口收起时不可交互，保留节点以便连续反向开合。时间更新只由内部 AudioPlayer 订阅。 */
export function MediaControl({ translate: override }: {
  /** 使用宿主的 chat 翻译命名空间，缺省继承 SDK 文案。 */ translate?(key: string): string;
}) {
  const controller = useContext(MediaContext);
  const inherited = use_control_translation("chat");
  if (!controller) throw new Error("MediaControl requires MediaProvider");
  const translate = override ?? inherited;
  const track = useSyncExternalStore(controller.subscribe, () => controller.get_snapshot().track, () => null);
  const playing = useSyncExternalStore(controller.subscribe, () => controller.get_snapshot().state === "playing", () => false);
  const queue = useSyncExternalStore(controller.subscribe, () => controller.get_snapshot().queue, () => controller.get_snapshot().queue);
  const visible = Boolean(track || queue.length);
  const [open, set_open] = useState(false);
  if (!visible && open) set_open(false);
  const label = translate("audio.media");
  return <Popover open={visible && open} onOpenChange={set_open}>
    <span className="dc-media-slot" data-visible={visible || undefined} inert={!visible}>
      <PopoverTrigger asChild>
        <Button type="button" size="icon" className="dc-media-trigger" aria-label={label} title={track?.title ?? label}>
          <svg aria-hidden="true" viewBox="0 0 16 16" fill="currentColor" data-playing={playing || undefined}>
            {[2, 6, 10, 14].map(x => <g key={x}><rect x={x - 1} y="1" width="2" height="14" rx="1" /></g>)}
          </svg>
        </Button>
      </PopoverTrigger>
    </span>
    <PopoverContent side="bottom" align="start" sideOffset={8} className="dc-media-popover" aria-label={label}>
      <div className="dc-media-head">
        <span>{label}</span>
        <MediaVolume controller={controller} label={translate("audio.volume")} />
        <Button type="button" size="icon" aria-label={translate("audio.stop")} title={translate("audio.stop")} onClick={() => controller.stop()}><X /></Button>
      </div>
      {track && <AudioPlayer {...track} variant="standard" translate={translate} />}
      {queue.length > 0 && <>
        <div className="dc-media-head">
          <span>{translate("audio.up_next")}</span>
          <Button type="button" size="compact" onClick={() => controller.clear()}>{translate("audio.clear")}</Button>
        </div>
        <div className="dc-media-queue">
          {queue.map((item, index) => <div className="dc-media-row" key={`${index}:${item.src}`}>
            <Button type="button" size="full" onClick={() => void controller.next(index).catch(() => { /* 播放错误由当前曲目展示。 */ })}>
              <Play aria-hidden /><span className="dc-audio-title">{item.title}</span>
            </Button>
            <Button type="button" size="icon" aria-label={`${translate("audio.remove")} ${item.title}`} onClick={() => controller.remove(index)}><X /></Button>
          </div>)}
        </div>
      </>}
    </PopoverContent>
  </Popover>;
}
