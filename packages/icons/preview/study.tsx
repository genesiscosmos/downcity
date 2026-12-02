/** 本轮仅三图：真实渐变/接触影同源，72px按钮内32px，旧12收在次级且不冒充验收。 */
import { useEffect, useState, useId } from "react";
import { Button } from "../../ui/src/components/button";
import { evaluate_icon, surface_defs, surface_fill, surface_paint, react_prefix, icon_tokens } from "@downcity/icons";
import { folder_definition } from "@downcity/icons/definitions/folder";
import { mail_definition } from "@downcity/icons/definitions/mail";
import { inbox_definition } from "@downcity/icons/definitions/inbox";
import { icon_definitions } from "@downcity/icons/registry";
import { legacy_folder_definition } from "./legacy_folder";
import { legacy_inbox_definition } from "./legacy_inbox";
import { use_icon_motion } from "../src/react/use_icon_motion";
import { use_studio_timeline } from "./use_studio_timeline";
import type { FrameProps, IconTestProps } from "./types";
const definitions = [folder_definition, mail_definition, inbox_definition];
const legacy = icon_definitions.filter((definition) => definition.id !== "mail").map((definition) => definition.id === "folder" ? legacy_folder_definition : definition.id === "inbox" ? legacy_inbox_definition : definition);
declare const __ICON_SOURCES__: Record<string, string>;
/** 预览不是第二套绘图：从同一纯帧生成path及有限defs。 */
export function StudyFrame({ definition, time = 0, variant = "layered", size = 32 }: FrameProps) {
 const prefix = react_prefix(useId());
 const nodes = evaluate_icon(definition, time, variant);
 const resources = nodes.some((node) => node.surface || node.shadow);
 return <svg data-frame-icon={definition.id} width={size} height={size} viewBox={definition.view_box?.join(" ") ?? "0 0 24 24"} fill="none" stroke={variant === "outline" ? "currentColor" : surface_paint("edge", definition.materials)} strokeWidth={icon_tokens.stroke.boundary} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{resources ? <defs dangerouslySetInnerHTML={{ __html: surface_defs(prefix, definition.materials) }} /> : null}{nodes.map((node) => <path key={node.key} data-node={node.key} d={node.d} fill={surface_fill(node,prefix,definition.materials)} stroke={node.no_stroke ? "none" : surface_paint(node.stroke,definition.materials)} strokeWidth={node.stroke_width} opacity={node.opacity} filter={node.shadow ? `url(#${prefix}-contact)` : undefined} />)}</svg>;
}
function StudyButton({ definition }: IconTestProps) {
 // 一次演示：360ms展开、90ms短停、280ms收回，公共时钟仍只管理0–1。
 const timeline = use_studio_timeline(730);
 const [hover, set_hover] = useState(false);
 const [preview_open, set_preview_open] = useState(false);
 const [clicked, set_clicked] = useState(false);
 const hover_pose = use_icon_motion({ motion:"auto", active:hover, base_progress:0, running:false, duration:360 });
 const phase = timeline.time < 360/730 ? timeline.time*730/360 : timeline.time < 450/730 ? 1 : 1-(timeline.time*730-450)/280;
 const pose = timeline.reduced ? (preview_open ? 1 : 0) : clicked ? (timeline.playing ? Math.max(0,Math.min(1,phase)) : 0) : hover_pose;
 return <div className="study-button" data-study={definition.id} data-time={timeline.time} data-playing={timeline.playing}><Button variant="outline" className="icon-test-button" aria-label={`测试${definition.label}`} onPointerEnter={() => {set_hover(true);set_clicked(false);}} onPointerLeave={() => set_hover(false)} onFocus={(event) => set_hover(event.currentTarget.matches(":focus-visible"))} onBlur={() => set_hover(false)} onClick={() => { set_clicked(true); if(timeline.reduced) set_preview_open(!preview_open); else timeline.replay(); }}><StudyFrame definition={definition} time={pose} /></Button><span>{definition.label}</span><small>点击重播</small></div>;
}
export function Study() {
 const [dark,set_dark] = useState(false);
 const [accent,set_accent] = useState("#5393ff");
 const [selected,set_selected] = useState("folder");
 const [time,set_time] = useState(0);
 const definition = definitions.find((item) => item.id === selected)!;
 useEffect(() => { document.documentElement.dataset.theme="downcity"; document.documentElement.classList.toggle("dark",dark); },[dark]);
 return <main className="study-page" style={{"--icon-accent":accent} as React.CSSProperties}><header className="preview-intro"><span className="eyebrow">LAYERED STUDY / 03</span><h1>先看这三个。</h1><p>浅前面、圆润层次、明显展开。方向待你验收。</p></header><div className="display-controls"><label>强调色 <input type="color" aria-label="强调色" value={accent} onChange={(event)=>set_accent(event.target.value)} /></label><label><input type="checkbox" checked={dark} onChange={(event)=>set_dark(event.target.checked)} />深色</label><span>悬停展开 · 点击完整播放</span></div><section className="study-grid" aria-label="本轮三个图标">{definitions.map((item)=><StudyButton key={item.id} definition={item} />)}</section>
 <section><div className="section-heading"><h2>静止 / 展开</h2><span>实际32px</span></div><div className="study-poses">{definitions.map((item)=><div key={item.id}><span>{item.label}</span>{[0,.5,1].map((pose)=><div key={pose}><StudyFrame definition={item} time={pose} /><small>{pose===0?"静止":pose===1?"最大展开":"中间"}</small></div>)}</div>)}</div></section>
 <details className="study-small"><summary>32 / 24 / 16px · 同源轮廓对照</summary>{definitions.map((item)=><div key={item.id} className="study-size-row"><span>{item.label}</span>{[32,24,16].map((size)=><div key={size}><StudyFrame definition={item} size={size} /><StudyFrame definition={item} size={size} variant="outline" /><small>{size}px</small></div>)}</div>)}</details>
 <details className="study-inspector"><summary>结构、六种材质与真实源码</summary><div className="controls">{definitions.map((item)=><Button key={item.id} variant="ghost" onClick={()=>{set_selected(item.id);set_time(0);}}>{item.label}</Button>)}</div><label>动作帧 <input aria-label="结构动作帧" type="range" min="0" max="1" step=".01" value={time} onChange={(event)=>set_time(Number(event.target.value))}/></label><div className="study-anatomy"><StudyFrame definition={definition} time={time} size={112} /><div className="semantic-paints">{["back","edge","paper","ink","front","highlight"].map((role)=><span key={role}><i style={{background:surface_paint(role as "front",true)}}/>{role}</span>)}</div></div><details><summary>实际节点JSON</summary><pre>{JSON.stringify(evaluate_icon(definition,time,"layered"),null,2)}</pre></details><details><summary>真实定义源码</summary><pre>{__ICON_SOURCES__[selected]}</pre></details></details>
 <details className="legacy-studies"><summary>上一轮12个旧稿 · 未验收</summary><p>保留用于比较，不代表本轮方向已扩展到整组。</p><div className="family-grid">{legacy.map((item)=><div key={item.id}><StudyFrame definition={item} /><small>{item.label}</small></div>)}</div></details><footer>本轮只判断文件夹、邮件、收件盘；不替换生产Desktop。</footer></main>;
}
