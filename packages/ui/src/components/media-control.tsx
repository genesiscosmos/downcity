/** 窗口媒体入口与队列。宿主持有控制器，收起弹层、离开页面都不影响播放。 */
import { useContext, useSyncExternalStore, type ReactNode } from "react";
import { AudioLines, Music2, Play, X } from "lucide-react";
import type { MediaController } from "../lib/media-controller";
import { use_control_translation } from "../lib/control-messages";
import { AudioPlayer, MediaContext } from "./audio-player";
import { Popover, PopoverTrigger, PopoverContent } from "./popover";
import { Button } from "./button";

/** 将一份播放控制器提供给所有消息、预览与全局控件。 */
export function MediaProvider({ controller, children }: {
  /** 与窗口同生命周期的播放控制器，由拥有者在窗口销毁时停止。 */ controller: MediaController;
  /** 可以独立切换或卸载的内容和播放器入口。 */ children: ReactNode;
}) {
  return <MediaContext.Provider value={controller}>{children}</MediaContext.Provider>;
}

/** 空闲时完全移除入口。时间更新只由内部 AudioPlayer 订阅。 */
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
  if (!track && !queue.length) return null;
  const label = translate("audio.media");
  return <Popover>
    <PopoverTrigger asChild>
      <Button type="button" size="icon" className="dc-media-trigger" aria-label={label} title={track?.title ?? label}>
        {playing ? <AudioLines aria-hidden /> : <Music2 aria-hidden />}
      </Button>
    </PopoverTrigger>
    <PopoverContent side="bottom" align="start" sideOffset={8} className="dc-media-popover" aria-label={label}>
      <div className="dc-media-head">
        <span>{label}</span>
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
