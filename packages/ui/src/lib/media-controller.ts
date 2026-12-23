/**
 * 独立页面与文档示例的内存播放器。Desktop 由 Media Block 提供受控实现。媒体元素只在首次播放时创建，与 React 消息、弹层与页面的挂载周期无关。
 * 相同资源按 src 同步，队列只包含待播项，已切走的文件仅保留有界的续播进度。
 */
export interface MediaTrack {
  /** 宿主解析后的可播放地址，同时用作当前窗口中的曲目标识。 */
  src: string;
  /** 展示给用户的文件名或标题。 */
  title: string;
  /** 可选的原文件入口，使用宿主支持的导航协议。 */
  href?: string;
}

export interface MediaSnapshot {
  /** 当前选择的曲目；未选中时为空。 */
  track: MediaTrack | null;
  /** 当前音频的真实播放状态，加载与播放失败单独表达。 */
  state: "idle" | "loading" | "playing" | "paused" | "ended" | "error";
  /** 已播放秒数。 */
  position: number;
  /** 文件总秒数，元数据未到达时为零。 */
  duration: number;
  /** 最近一次非零音量，范围 (0, 1]，静音不覆盖它。 */
  volume: number;
  /** 是否关闭声音，独立于音量值。 */
  muted: boolean;
  /** 用户或宿主显式添加的待播曲目，按顺序自动播放。 */
  queue: readonly MediaTrack[];
}

/** 播放器只依赖可观察快照和用户意图；允许宿主在独立进程实现播放策略。 */
export type MediaControls = Pick<MediaController, "subscribe" | "get_snapshot" | "position" | "playback_time" |
  "play" | "pause" | "seek" | "set_volume" | "remove" | "clear" | "next" | "stop">;

export class MediaController {
  private audio?: HTMLAudioElement;
  private readonly listeners = new Set<() => void>();
  private readonly positions = new Map<string, number>();
  private snapshot: MediaSnapshot = { track: null, state: "idle", position: 0, duration: 0, volume: 1, muted: false, queue: [] };
  private generation = 0;

  get_snapshot = () => this.snapshot;
  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => { this.listeners.delete(notify); };
  };

  private publish(patch: Partial<MediaSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach(notify => notify());
  }

  /** 切歌时彻底释放旧媒体，旧事件与迟到的 play Promise 均不能改变新曲目的状态。 */
  private release() {
    this.generation++;
    const audio = this.audio;
    this.audio = undefined;
    if (!audio) return;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
  }

  private remember(src: string, position: number) {
    this.positions.delete(src);
    if (position <= 0 || src.length > 4096) return;
    if (this.positions.size >= 64) this.positions.delete(this.positions.keys().next().value!);
    this.positions.set(src, position);
  }

  position(src: string) {
    return this.snapshot.track?.src === src ? this.snapshot.position : this.positions.get(src) ?? 0;
  }

  /** 仅供可见播放进度逐帧取样；快照仍按媒体事件发布，避免整条消息随帧刷新。 */
  playback_time(src: string) {
    return this.audio && this.snapshot.track?.src === src && this.snapshot.state === "playing"
      ? this.audio.currentTime : this.position(src);
  }

  private select(track: MediaTrack) {
    const previous = this.snapshot.track;
    if (previous && this.audio && !this.audio.ended) this.remember(previous.src, this.audio.currentTime);
    this.release();
    const audio = new Audio();
    this.audio = audio;
    const position = this.positions.get(track.src) ?? 0;
    audio.volume = this.snapshot.volume;
    audio.muted = this.snapshot.muted;
    audio.onloadedmetadata = () => {
      if (audio !== this.audio) return;
      if (position && position < audio.duration) audio.currentTime = position;
      this.publish({ duration: Number.isFinite(audio.duration) ? audio.duration : 0, position: audio.currentTime });
    };
    audio.ontimeupdate = () => {
      if (audio === this.audio) this.publish({ position: audio.currentTime });
    };
    audio.onplaying = () => {
      if (audio === this.audio && !audio.paused) this.publish({ state: "playing" });
    };
    audio.onpause = () => {
      if (audio === this.audio && audio.paused && !audio.ended && !audio.error) this.publish({ state: "paused" });
    };
    audio.onerror = () => {
      if (audio === this.audio) this.publish({ state: "error" });
    };
    audio.onended = () => {
      if (audio !== this.audio) return;
      this.positions.delete(track.src);
      if (this.snapshot.queue.length) void this.next().catch(() => {});
      else this.publish({ state: "ended", position: 0 });
    };
    this.publish({ track, position, duration: 0, state: "loading" });
    audio.src = track.src;
    return audio;
  }

  async play(track = this.snapshot.track, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    if (!track) return this.next(0, signal);
    const audio = this.audio && this.snapshot.track?.src === track.src && this.snapshot.state !== "error" ? this.audio : this.select(track);
    if (audio.ended) audio.currentTime = 0;
    const generation = ++this.generation;
    const abort = () => { if (generation === this.generation) this.pause(); };
    signal?.addEventListener("abort", abort, { once: true });
    try {
      await audio.play();
      if (generation !== this.generation || audio.paused) throw new Error("Playback superseded");
      this.publish({ state: "playing" });
    } catch (reason) {
      if (generation === this.generation) this.publish({ state: "error" });
      throw reason;
    } finally { signal?.removeEventListener("abort", abort); }
  }

  pause() {
    if (!this.audio || this.audio.ended || this.audio.error) return;
    this.generation++;
    this.audio.pause();
    this.publish({ state: "paused", position: this.audio.currentTime });
  }

  /** 未播放的消息可以预选起点，不打断正在播放的其他音频。 */
  seek(seconds: number, src = this.snapshot.track?.src) {
    if (!src || !Number.isFinite(seconds) || seconds < 0) throw new Error("Invalid playback position");
    if (src !== this.snapshot.track?.src) {
      this.remember(src, seconds);
      this.publish({});
      return;
    }
    if (!this.audio || !this.snapshot.duration) throw new Error("Audio metadata unavailable");
    this.audio.currentTime = Math.min(seconds, this.snapshot.duration);
    this.publish({ position: this.audio.currentTime, state: this.audio.paused ? "paused" : this.snapshot.state });
  }

  /** 拖至零时记住拖动起点，避免恢复到临近零的中间采样值。 */
  set_volume(value: number, restore_volume = this.snapshot.volume) {
    if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error("Invalid volume");
    const volume = value || (restore_volume > 0 && restore_volume <= 1 ? restore_volume : this.snapshot.volume);
    if (this.audio) {
      this.audio.volume = volume;
      this.audio.muted = value === 0;
    }
    this.publish({ volume, muted: value === 0 });
  }

  toggle_mute() { this.set_volume(this.snapshot.muted ? this.snapshot.volume : 0); }

  enqueue(track: MediaTrack) {
    if (this.snapshot.queue.length >= 50) throw new Error("Playback queue is full");
    this.publish({ queue: [...this.snapshot.queue, track] });
  }

  remove(index: number) { this.publish({ queue: this.snapshot.queue.filter((_, i) => i !== index) }); }
  clear() { this.publish({ queue: [] }); }

  async next(index = 0, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    const track = this.snapshot.queue[index];
    if (!track) throw new Error("No queued audio");
    this.remove(index);
    await this.play(track, signal);
  }

  stop() {
    this.release();
    this.positions.clear();
    this.publish({ track: null, state: "idle", position: 0, duration: 0, queue: [] });
  }
}
