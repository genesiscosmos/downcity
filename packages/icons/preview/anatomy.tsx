/** 图标检查器：从真实 draw(frame) 拆分部件，绝不另画一套示意路径。 */
import { useState } from "react";
import { evaluate_icon, resolve_paint, default_motion, evaluate_motion, icon_tokens } from "@downcity/icons";
import type { IconPart, MotionSpec } from "@downcity/icons";
import { folder_definition } from "@downcity/icons/definitions/folder";
import { file_definition } from "@downcity/icons/definitions/file";
import { inbox_definition } from "@downcity/icons/definitions/inbox";
import { FolderIcon, FileIcon, InboxIcon } from "@downcity/icons/react";
import type { AnatomyChoice } from "./types";
import { MotionControls } from "./motion_controls";
import { use_studio_timeline } from "./use_studio_timeline";

declare const __ICON_SOURCES__: Record<string, string>;
const choices: AnatomyChoice[] = [folder_definition, file_definition, inbox_definition].map((definition) => ({ definition, source: __ICON_SOURCES__[definition.id] }));
const part_labels: Record<IconPart, string> = { back: "后层", content: "内容", front: "前层", detail: "细节" };
const part_notes: Record<IconPart, string> = { back: "固定底座与后腔", content: "纸张和信息", front: "实体前面，遮挡内部内容", detail: "折角或局部反光" };
const offsets: Record<IconPart, number> = { back: -7, content: 0, front: 7, detail: 7 };
const paint_labels: Record<string, string> = { back: "后层色", front: "前层色", paper: "纸张", edge: "边界", ink: "内容线", highlight: "亮边", currentColor: "继承色" };

export function Anatomy() {
  const [selected_id, set_selected_id] = useState("folder");
  const [accent, set_accent] = useState("#5676c7");
  const [motion_spec, set_motion_spec] = useState<MotionSpec>(folder_definition.motion ?? default_motion);
  const timeline = use_studio_timeline(motion_spec.duration);
  const progress = timeline.time;
  const [exploded, set_exploded] = useState(false);
  const [selected_part, set_selected_part] = useState<IconPart | null>(null);
  const [hidden_parts, set_hidden_parts] = useState<IconPart[]>([]);
  const [source_mode, set_source_mode] = useState(false);
  const choice = choices.find((item) => item.definition.id === selected_id)!;
  const definition = choice.definition;
  const frame = { linear_time: progress, ...evaluate_motion(motion_spec, progress), variant: "layered" as const };
  const nodes = evaluate_icon(definition, progress, frame.variant, motion_spec);
  const parts = [...new Set(nodes.map((node) => node.part).filter((part): part is IconPart => !!part))];
  const paints = [...new Set(nodes.flatMap((node) => [node.fill, node.stroke]).filter((paint) => paint && paint !== "none"))];
  const inspected_nodes = selected_part ? nodes.filter((node) => node.part === selected_part) : nodes;
  const object_view = JSON.stringify({ id: definition.id, motion_spec, frame, nodes: inspected_nodes }, null, 2);
  function choose(id: string) {
    timeline.seek(0);
    timeline.set_loop(false);
    set_motion_spec(choices.find((item) => item.definition.id === id)!.definition.motion ?? default_motion);
    set_selected_id(id);
    set_selected_part(null);
    set_hidden_parts([]);
  }
  return <section className="anatomy" aria-labelledby="anatomy-heading">
    <div className="section-heading"><div><span className="eyebrow">01 / 结构与材质</span><h2 id="anatomy-heading">一个 icon，拆开看</h2></div><p>同一份定义，生成组件、静态 SVG 和这里的每一层。</p></div>
    <div className="material-controls"><span>图标强调色</span>{["#5676c7", "#2b8a78", "#a56a35", "#7861ac"].map((color) => <button key={color} type="button" aria-label={`强调色 ${color}`} aria-pressed={accent === color} style={{ background: color }} onClick={() => set_accent(color)} />)}<label>自定义 <input aria-label="自定义强调色" type="color" value={accent} onChange={(event) => set_accent(event.target.value)} /></label><small>只作用于材质样例，不改 Desktop 主题。</small></div>
    <div className="object-picks" style={{ "--icon-accent": accent } as React.CSSProperties} role="group" aria-label="选择拆解图标">{[FolderIcon, FileIcon, InboxIcon].map((Component, index) => <button key={choices[index].definition.id} type="button" className="object-pick" aria-pressed={selected_id === choices[index].definition.id} onClick={() => choose(choices[index].definition.id)}><Component variant="layered" style={{ width: 48, height: 48 }} /><span>{choices[index].definition.label}</span><code>{choices[index].definition.id}</code></button>)}</div>
    <div className="anatomy-workspace" style={{ "--icon-accent": accent } as React.CSSProperties}>
      <div className="anatomy-canvas">
        <div className="canvas-toolbar"><span>24 × 24 · Layered</span><button type="button" className="small-control" aria-pressed={exploded} onClick={() => set_exploded(!exploded)}>{exploded ? "合拢图层" : "展开图层"}</button></div>
        <svg className="anatomy-svg" viewBox="-6 -13 36 50" role="img" aria-label={`${definition.label}，${exploded ? "图层展开示意，不是交互动作" : "组合视图"}`} fill="none" stroke={resolve_paint("edge")} strokeWidth={icon_tokens.stroke.boundary} strokeLinecap="round" strokeLinejoin="round">
          {nodes.map((node) => <g key={node.key} data-node={node.key} data-part={node.part} transform={`translate(0 ${exploded && node.part ? offsets[node.part] : 0})`} opacity={node.part && hidden_parts.includes(node.part) ? 0 : selected_part && node.part !== selected_part ? 0.15 : 1}><path d={node.d} fill={resolve_paint(node.fill)} opacity={node.opacity} stroke={node.no_stroke ? "none" : resolve_paint(node.stroke)} strokeWidth={node.stroke_width} /></g>)}
        </svg>
        <p className="canvas-caption">{exploded ? "为看清结构而展开；不改变源图形。" : "实体前层遮挡内容，不用透明叠线冒充层叠。"}</p>
        <div className="pose-comparison" aria-label="同源姿态对照">{[{ time: 0, label: "静止" }, { time: 0.5, label: "中间 · 50% 时间" }, { time: 1, label: "结束" }].map((pose) => <button type="button" key={pose.time} onClick={() => timeline.seek(pose.time)} aria-label={`查看${pose.label}帧`}><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke={resolve_paint("edge")} strokeWidth={icon_tokens.stroke.boundary} strokeLinecap="round" strokeLinejoin="round">{evaluate_icon(definition, pose.time, "layered", motion_spec).map((node) => <path key={node.key} d={node.d} fill={resolve_paint(node.fill)} opacity={node.opacity} stroke={node.no_stroke ? "none" : resolve_paint(node.stroke)} strokeWidth={node.stroke_width} />)}</svg><span>{pose.label}</span></button>)}</div>
      </div>
      <div className="anatomy-inspector"><div className="inspector-title"><h3>视觉部件</h3><button type="button" className="text-control" onClick={() => { set_selected_part(null); set_hidden_parts([]); }}>显示全部</button></div>
        <p className="inspector-hint">选择部件查看真实节点；取消勾选可隐藏。</p>
        <div className="part-list">{parts.map((part) => <div className="part-row" key={part}><input type="checkbox" aria-label={`显示${part_labels[part]}`} checked={!hidden_parts.includes(part)} onChange={() => set_hidden_parts(hidden_parts.includes(part) ? hidden_parts.filter((item) => item !== part) : [...hidden_parts, part])} /><button type="button" aria-pressed={selected_part === part} onClick={() => set_selected_part(selected_part === part ? null : part)}><span>{part_labels[part]} <code>{part}</code></span><small>{part_notes[part]}</small><span className="node-count">{nodes.filter((node) => node.part === part).length} path</span></button></div>)}</div>
        <div className="paint-section"><h3>一个强调色，派生材质</h3><div className="paint-list">{paints.map((paint) => <span key={paint} title={resolve_paint(paint)}><i style={{ background: resolve_paint(paint) }} />{paint_labels[paint!] || paint}</span>)}</div><p className="inspector-hint">由 currentColor 派生。轮廓模式仍只用继承色。</p></div>
        <div className="definition-summary"><code>{definition.id}</code><span>{nodes.length} 个路径节点 · {parts.length} 个视觉部件</span></div>
      </div>
    </div>
    <details className="advanced-motion"><summary>高级动作草稿 <span>默认值已设计，无需调参</span></summary><MotionControls spec={motion_spec} timeline={timeline} parts={definition.id === "folder" ? ["front"] : definition.id === "inbox" ? ["content"] : ["detail"]} on_change={(next) => { timeline.pause(); set_motion_spec(next); }} on_reset={() => { timeline.seek(0); timeline.set_loop(false); set_motion_spec(definition.motion ?? default_motion); }} /></details>
    <details><summary>真实代码与当前帧</summary><div className="anatomy-code"><div className="code-toolbar"><div role="group" aria-label="定义查看方式"><button type="button" aria-pressed={!source_mode} onClick={() => set_source_mode(false)}>当前帧数据</button><button type="button" aria-pressed={source_mode} onClick={() => set_source_mode(true)}>定义源码</button></div><span>{source_mode ? `src/definitions/${definition.id}.ts` : selected_part ? `nodes · ${selected_part}` : "id + frame + nodes"}</span></div><pre tabIndex={0} aria-label={source_mode ? "真实定义源码" : "实时图标结构"}><code>{source_mode ? choice.source : object_view}</code></pre></div></details>
    <p className="structure-note"><strong>结构：</strong>名称与能力 → draw(frame) → 带部件与材质角色的 path 节点。线性时间 → 部件时段与贝塞尔 → 同构参数形变 → React / 静态 SVG。源码显示已落盘的建议值，当前帧 JSON 包含你的调校草稿；展开视图不参与动画。不支持任意 SVG 自动 morph。</p>
  </section>;
}
