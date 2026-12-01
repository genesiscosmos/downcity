/** 可编辑节奏与部件时段；图表直接显示草稿曲线，进度取真实核心结果。 */
import { evaluate_motion } from "@downcity/icons";
import type { CubicBezier, IconPart } from "@downcity/icons";
import { Button } from "../../ui/src/components/button";
import type { MotionControlsProps } from "./types";
const labels: Record<IconPart, string> = { back: "后层", content: "内容", front: "前层", detail: "细节" };
export function MotionControls({ spec, on_change, timeline, parts, on_reset }: MotionControlsProps) {
  const { time, playing, loop, reduced } = timeline;
  const frame = evaluate_motion(spec, time);
  const curve = spec.cubic_bezier;
  const percent = (value: number) => Math.round(value * 100);
  return <div className="motion-studio" aria-label="动效调校台">
    <div className="studio-heading"><h3>时间与节奏</h3><span>本地草稿 · 不写入 Desktop</span></div>
    <div className="studio-playback"><Button variant="outline" disabled={reduced} onClick={playing ? timeline.pause : timeline.play}>{playing ? "暂停时间轴" : "播放时间轴"}</Button><Button variant="ghost" onClick={() => timeline.seek(0)}>回到起点</Button><label><input type="checkbox" checked={loop} onChange={(event) => timeline.set_loop(event.target.checked)} /> 往返循环</label></div>
    {reduced ? <p role="status">系统已减少动态效果。播放关闭，仍可拖动时间查看每帧。</p> : null}
    <div className="pose-control"><label htmlFor="anatomy-progress">线性时间 <output data-testid="linear-time">{percent(time)}% · {Math.round(time * spec.duration)} ms</output></label><input id="anatomy-progress" type="range" min="0" max="1" step="0.001" value={time} onChange={(event) => timeline.seek(Number(event.target.value))} /><div><span>0 ms</span><span>{spec.duration} ms</span></div></div>
    <div className="studio-parameters"><label>单程时长 <input aria-label="单程时长" type="number" min="80" max="2000" step="10" value={spec.duration} onChange={(event) => { const value = event.target.valueAsNumber; if (Number.isFinite(value) && value >= 80 && value <= 2000) on_change({ ...spec, duration: value }); }} /> ms</label><label>力度 <input aria-label="运动力度" type="range" min="0" max="1.5" step="0.05" value={spec.amplitude} onChange={(event) => on_change({ ...spec, amplitude: Number(event.target.value) })} /><output>{spec.amplitude.toFixed(2)}×</output></label></div>
    <div className="curve-editor"><svg viewBox="-16 -14 148 145" role="img" aria-label={`贝塞尔曲线，线性时间 ${percent(time)}%，缓动姿态 ${percent(frame.progress)}%`}><path d="M0 0 V100 H100 M0 0 L100 100" className="curve-grid" transform="translate(0 100) scale(1 -1)" /><g transform="translate(0 100) scale(1 -1)"><path d={`M0 0 L${curve[0] * 100} ${curve[1] * 100} M100 100 L${curve[2] * 100} ${curve[3] * 100}`} className="curve-handles" /><path d={`M0 0 C${curve[0] * 100} ${curve[1] * 100} ${curve[2] * 100} ${curve[3] * 100} 100 100`} className="curve-path" /><circle cx={curve[0] * 100} cy={curve[1] * 100} r="3" className="curve-handle" /><circle cx={curve[2] * 100} cy={curve[3] * 100} r="3" className="curve-handle" /><circle cx={time * 100} cy={frame.progress * 100} r="4" className="curve-marker" /></g><text x="0" y="120">线性时间 →</text></svg>
      <div><div className="bezier-inputs">{["x1", "y1", "x2", "y2"].map((name, index) => <label key={name}>{name}<input aria-label={`贝塞尔 ${name}`} type="number" min="0" max="1" step="0.01" value={curve[index]} onChange={(event) => { const value = event.target.valueAsNumber; if (Number.isFinite(value) && value >= 0 && value <= 1) { const next = [...curve]; next[index] = value; on_change({ ...spec, cubic_bezier: next as unknown as CubicBezier }); } }} /></label>)}</div><p>缓动姿态 {percent(frame.progress)}%<br />曲线只管时间；形变由图标几何定义。</p></div>
    </div>
    <details className="track-editor" open><summary>部件时段 <span>各自缓动，不强制同步</span></summary><div className="track-list">{parts.map((part) => {
      const track = spec.tracks[part] ?? { start: 0, end: 1 };
      return <div className="track-row" key={part}><div className="track-label"><span>{labels[part]}</span><output>{percent(frame.parts[part])}% 姿态</output></div><div className="track-bar" aria-hidden="true"><i style={{ left: `${percent(track.start)}%`, width: `${percent(track.end - track.start)}%` }} /><b style={{ left: `${percent(time)}%` }} /></div><div className="track-inputs"><label>起 <input aria-label={`${labels[part]}轨道开始`} type="number" min="0" max={+(track.end - 0.01).toFixed(2)} step="0.01" value={track.start} onChange={(event) => { const start = event.target.valueAsNumber; if (Number.isFinite(start) && start >= 0 && start < track.end) on_change({ ...spec, tracks: { ...spec.tracks, [part]: { ...track, start } } }); }} /></label><label>止 <input aria-label={`${labels[part]}轨道结束`} type="number" min={+(track.start + 0.01).toFixed(2)} max="1" step="0.01" value={track.end} onChange={(event) => { const end = event.target.valueAsNumber; if (Number.isFinite(end) && end > track.start && end <= 1) on_change({ ...spec, tracks: { ...spec.tracks, [part]: { ...track, end } } }); }} /></label></div></div>;
    })}</div><p>只调参与形变的部件；其余几何保持固定。</p></details>
    <Button variant="ghost" onClick={on_reset}>重置调校</Button>
  </div>;
}
