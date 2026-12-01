/** 调校草稿的播放器；独立于生产 React 图标。手动播放也尊重 reduced-motion。 */
import { useEffect, useRef, useState } from "react";
export function use_studio_timeline(duration: number) {
  const [time, set_time] = useState(0);
  const [playing, set_playing] = useState(false);
  const [revision, set_revision] = useState(0);
  const [loop, set_loop] = useState(false);
  const [reduced, set_reduced] = useState(false);
  const current = useRef(0);
  const direction = useRef(1);
  const frame = useRef<number | undefined>(undefined);
  const cancel = () => {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = undefined;
  };
  const pause = () => { cancel(); set_playing(false); };
  const seek = (value: number) => { pause(); current.current = value; set_time(value); direction.current = 1; };
  useEffect(() => {
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => { set_reduced(query.matches); if (query.matches || document.hidden) pause(); };
    update();
    query.addEventListener("change", update);
    document.addEventListener("visibilitychange", update);
    return () => { cancel(); query.removeEventListener("change", update); document.removeEventListener("visibilitychange", update); };
  }, []);
  useEffect(() => {
    if (!playing || reduced || document.hidden) return;
    let previous: number | undefined;
    const tick = (now: number) => {
      const delta = previous === undefined ? 0 : (now - previous) / duration;
      previous = now;
      let next = current.current + delta * direction.current;
      if (loop) {
        // 往返循环，端点不跳回；长时间停顿也保持合法姿态。
        let phase = direction.current === 1 ? current.current : 2 - current.current;
        phase = (phase + delta) % 2;
        direction.current = phase < 1 ? 1 : -1;
        next = phase < 1 ? phase : 2 - phase;
      } else if (next >= 1 || next <= 0 && direction.current === -1) {
        next = direction.current === 1 ? 1 : 0;
        current.current = next; set_time(next); set_playing(false); frame.current = undefined; return;
      }
      current.current = next; set_time(next);
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
    return cancel;
  }, [playing, loop, reduced, duration, revision]);
  const play = () => {
    if (reduced || document.hidden) return;
    if (current.current === 1 && !loop) { current.current = 0; set_time(0); direction.current = 1; }
    set_playing(true);
  };
  // 演示按钮显式从起点重播；不改变生产图标的事件/业务语义。
  const replay = () => {
    cancel(); current.current = 0; direction.current = 1; set_time(0);
    if (reduced || document.hidden) { set_playing(false); return; }
    set_revision((value) => value + 1); set_playing(true);
  };
  return { time, playing, loop, reduced, set_loop, play, pause, seek, replay };
}
