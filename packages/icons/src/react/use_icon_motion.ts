/** 实例拥有动画时钟与订阅；render 阶段不读取浏览器，SSR 首帧稳定。 */
import { useEffect, useRef, useState } from "react";
import type { MotionOptions } from "../types/react";

export function use_icon_motion({ motion, active, play_key, base_progress, running, duration, cycle = false }: MotionOptions): number {
  const target = active ? 1 : base_progress;
  const [progress, set_progress] = useState(target);
  const current = useRef(target);
  const previous_key = useRef(play_key);
  const first_effect = useRef(true);
  useEffect(() => {
    let frame: number | undefined;
    let disposed = false;
    let local_progress = current.current;
    const replay = !first_effect.current && previous_key.current !== play_key && active === undefined;
    previous_key.current = play_key;
    first_effect.current = false;
    if (motion === "off") {
      current.current = target;
      set_progress(target);
      return;
    }
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const assign = (value: number) => {
      if (disposed) return;
      local_progress = value;
      current.current = value;
      set_progress(value);
    };
    const cancel = () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      frame = undefined;
    };
    // 动画中断取当前进度继续；完成事件不写回业务状态。
    const start = (allow_replay: boolean) => {
      cancel();
      if (motion !== "auto" || query.matches || document.hidden) {
        assign(target);
        return;
      }
      let started_at: number | undefined;
      // 完整循环的重复事件从0重播；普通目标姿态仍从中断处连续返回。
      const from = allow_replay && cycle ? 0 : local_progress;
      if (allow_replay && cycle) assign(0);
      const tick = (time: number) => {
        if (disposed) return;
        started_at ??= time;
        const elapsed = time - started_at;
        if (running) {
          assign((from + elapsed / duration) % 1);
          frame = window.requestAnimationFrame(tick);
          return;
        }
        // 单次动作先走向目标再回到基础姿态，无无限 hover 循环。
        if (allow_replay && cycle) {
          const t = Math.min(1, elapsed / duration);
          assign(t);
          if (t < 1) frame = window.requestAnimationFrame(tick);
          return;
        }
        if (allow_replay) {
          const outward = duration * (1 - from);
          const inward = duration * (1 - target);
          const total = outward + inward;
          assign(elapsed < outward ? from + elapsed / duration : Math.max(target, 1 - (elapsed - outward) / duration));
          if (elapsed < total) frame = window.requestAnimationFrame(tick);
          return;
        }
        // 只推进线性时间，轨道与曲线统一由纯核心求值。反向沿同一路径回走，不重启另一条曲线。
        const t = Math.min(1, elapsed / Math.max(1, duration * Math.abs(target - from)));
        assign(from + (target - from) * t);
        if (t < 1) frame = window.requestAnimationFrame(tick);
      };
      if (running || allow_replay || from !== target) frame = window.requestAnimationFrame(tick);
    };
    // 隐藏/reduced-motion 后不补播旧事件，只对齐当前业务目标。
    const on_environment_change = () => start(false);
    query.addEventListener("change", on_environment_change);
    document.addEventListener("visibilitychange", on_environment_change);
    start(replay);
    return () => {
      disposed = true;
      cancel();
      query.removeEventListener("change", on_environment_change);
      document.removeEventListener("visibilitychange", on_environment_change);
    };
  }, [motion, active, play_key, base_progress, running, target, duration, cycle]);
  // off 无需等待 effect，受控状态在 SSR/首帧也准确。
  return motion === "off" ? target : progress;
}
