/** 可见消息串行提取音频包络；只缓存短地址和采样结果，不保留解码后的 PCM。 */
import { useEffect, useState, type RefObject } from "react";

const cache = new Map<string, number[]>();
const pending = new Map<string, Promise<number[]>>();
const max_bytes = 20 * 1024 * 1024;
let queue = Promise.resolve();

/** 对时间窗累积各声道能量，再压缩动态范围，保留人声停顿。 */
function sample_envelope(buffer: AudioBuffer) {
  const levels = Array<number>(52).fill(0);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < levels.length; i++) {
      const start = Math.floor(i * data.length / levels.length);
      const end = Math.floor((i + 1) * data.length / levels.length);
      let energy = 0;
      for (let j = start; j < end; j++) energy += data[j] * data[j];
      levels[i] += energy / Math.max(1, end - start);
    }
  }
  const maximum = Math.max(1e-10, ...levels);
  return levels.map(level => Math.pow(level / maximum, 0.5));
}

/** 无 Content-Length 时逐块校验大小。无法采样时保留 HTML 媒体播放与拖动。 */
async function decode(src: string) {
  const response = await fetch(src, { signal: AbortSignal.timeout(30000) });
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > max_bytes) {
    await response.body?.cancel();
    return [];
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > max_bytes) {
      await reader.cancel();
      return [];
    }
    chunks.push(chunk.value);
  }
  const decoder = new OfflineAudioContext(1, 1, 8000);
  return sample_envelope(await decoder.decodeAudioData(await new Blob(chunks).arrayBuffer()));
}

/** 相同地址共享在途工作。串行解码避免打开历史时同时分配多份长音频。 */
function waveform(src: string) {
  const cached = cache.get(src);
  if (cached) return Promise.resolve(cached);
  const existing = pending.get(src);
  if (existing) return existing;
  const task = queue.then(async () => {
    const levels = await decode(src);
    if (levels.length && src.length < 4096) {
      if (cache.size >= 128) cache.delete(cache.keys().next().value!);
      cache.set(src, levels);
    }
    return levels;
  }).catch(() => []).finally(() => pending.delete(src));
  pending.set(src, task);
  queue = task.then(() => undefined);
  return task;
}

/** 仅在波形靠近可见区域且媒体长度已知时采样。 */
export function use_audio_waveform(element: RefObject<HTMLElement | null>, src: string, enabled: boolean) {
  const [levels, set_levels] = useState<number[]>([]);
  useEffect(() => {
    if (!enabled || !element.current || typeof OfflineAudioContext === "undefined") return;
    let active = true;
    const read = () => void waveform(src).then(values => { if (active) set_levels(values); });
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer?.disconnect();
      read();
    }, { rootMargin: "160px" });
    if (observer) observer.observe(element.current);
    else read();
    return () => { active = false; observer?.disconnect(); };
  }, [element, enabled, src]);
  return levels;
}
