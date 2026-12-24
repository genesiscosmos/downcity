/**
 * 单个 Block 内的即时事件。生产者保留 publish，City 只获得可订阅的声明。
 * 发布等待 City 接收，不等待模型。各监听独立结算，失败不能把已提交的写入改报成失败。
 */
import type { BlockWatch, BlockWatchEvent, BlockWatchSource } from "./types/BlockWatch.js";

export function create_event(definition: Omit<BlockWatch, "start" | "journal">) {
  const listeners = new Set<BlockWatchSource>();
  const event: BlockWatch = {
    ...definition,
    start(source) {
      source.abort_signal.throwIfAborted();
      const stop = () => {
        listeners.delete(source);
        source.abort_signal.removeEventListener("abort", stop);
      };
      listeners.add(source);
      source.abort_signal.addEventListener("abort", stop, { once: true });
      return stop;
    },
  };
  async function publish(value: BlockWatchEvent, allowed?: (source: BlockWatchSource) => boolean) {
    const snapshot = structuredClone({ ...value, occurred_at: value.occurred_at ?? Date.now() });
    return Promise.allSettled([...listeners].map(async source => {
      if (source.abort_signal.aborted || allowed?.(source) === false || event.matches?.(source.input, snapshot) === false) return;
      await source.emit(structuredClone(snapshot));
    }));
  }
  return { event, publish };
}
