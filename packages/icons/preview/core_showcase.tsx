/** 原创母版的点击验收页；按钮直接消费公开React组件，检查器只投影真实定义。 */
import { useEffect, useState } from "react";
import { Button } from "../../ui/src/components/button";
import { WorkspaceIcon } from "@downcity/icons/react";
import { workspace_definition } from "@downcity/icons/definitions/workspace";
import { evaluate_icon, surface_paint } from "@downcity/icons";
import { icon_definitions } from "@downcity/icons/registry";
import { StudyFrame } from "./study";
import type { CoreDemoProps } from "./types";

declare const __ICON_SOURCES__: Record<string, string>;
const definitions = [workspace_definition];
const components = [WorkspaceIcon];
const meanings = ["点击播放"];
const part_labels = { back: "后层", content: "内嵌倒三角", front: "完整六边形", detail: "细节" };
function CoreDemo({ definition, Component, reduced, caption }: CoreDemoProps) {
  const [revision, set_revision] = useState(0);
  const [pose, set_pose] = useState(false);
  return <div className="study-button" data-core={definition.id} data-revision={revision}>
    <Button variant="outline" className="icon-test-button" aria-label={`测试${definition.label}`} onClick={() => { set_revision((value) => value + 1); set_pose((value) => !value); }}>
      {reduced ? <StudyFrame definition={definition} time={pose ? .5 : 0} /> : <Component variant="layered" motion="auto" play_key={revision} style={{ width: 32, height: 32 }} />}
    </Button><span>{definition.label}</span><small>{caption}</small>
  </div>;
}
export function CoreShowcase() {
  const [dark, set_dark] = useState(false);
  const [accent, set_accent] = useState("#557ea4");
  const [reduced, set_reduced] = useState(false);
  const [selected, set_selected] = useState("workspace");
  const [time, set_time] = useState(0);
  const [hidden, set_hidden] = useState<string[]>([]);
  const [mounted, set_mounted] = useState(true);
  const definition = definitions.find((item) => item.id === selected)!;
  const nodes = evaluate_icon(definition, time, "layered");
  const parts = [...new Set(nodes.map((node) => node.part!))];
  // 隐藏只属于检查器，不写回包定义。节点仍来自同一draw结果。
  const inspected = { ...definition, draw: (frame: Parameters<typeof definition.draw>[0]) => definition.draw(frame).filter((node) => !hidden.includes(node.part!)) };
  useEffect(() => { document.documentElement.dataset.theme = "downcity"; document.documentElement.classList.toggle("dark", dark); }, [dark]);
  useEffect(() => {
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => set_reduced(query.matches);
    update(); query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return <main className="study-page core-page" style={{ "--icon-accent": accent } as React.CSSProperties}>
    <header className="preview-intro"><span className="eyebrow">DOWNCITY / SHAPE STUDY</span><h1>工作空间</h1><p>完整六边形，内嵌倒三角。</p></header>
    <div className="display-controls"><label>强调色 <input type="color" aria-label="强调色" value={accent} onChange={(event) => set_accent(event.target.value)} /></label><label><input type="checkbox" checked={dark} onChange={(event) => set_dark(event.target.checked)} />深色</label><span>{reduced ? "减少动态：点击切换姿态" : "点击播放 · 再点重播 · 无业务操作"}</span></div>
    <section className="study-grid workspace-focus" aria-label="工作空间形变样例">{mounted ? definitions.map((item, index) => <CoreDemo key={item.id} definition={item} Component={components[index]} reduced={reduced} caption={meanings[index]} />) : <p role="status">样例已卸载，动画资源已释放。</p>}</section>
    <section><div className="section-heading"><h2>姿态对照</h2><span>32px真实尺寸</span></div><div className="study-poses">{definitions.map((item) => <div key={item.id}><span>{item.label}</span>{[0, .5, 1].map((pose) => <div key={pose}><StudyFrame definition={item} time={pose} /><small>{pose === 0 ? "静止" : pose === 1 ? "归位" : "舒展"}</small></div>)}</div>)}</div></section>
    <details className="study-small"><summary>真实小尺寸 · 材质 / 轮廓</summary>{definitions.map((item) => <div className="study-size-row" key={item.id}><span>{item.label}</span>{[32, 24, 16].map((size) => <div key={size}><StudyFrame definition={item} size={size} /><StudyFrame definition={item} size={size} variant="outline" /><small>{size}px</small></div>)}</div>)}</details>
    <details className="study-inspector"><summary>结构、材质和真实源码</summary><div className="controls">{definitions.map((item) => <Button key={item.id} onClick={() => { set_selected(item.id); set_time(0); set_hidden([]); }}>{item.label}</Button>)}</div><label>完整动作时间 <input aria-label="结构动作帧" type="range" min="0" max="1" step=".01" value={time} onChange={(event) => set_time(Number(event.target.value))} /><output>{Math.round(time * 100)}%</output></label>
      <div className="study-anatomy"><StudyFrame definition={inspected} time={time} size={120} /><div>{parts.map((part) => <label className="core-part" key={part}><input type="checkbox" checked={!hidden.includes(part)} onChange={() => set_hidden(hidden.includes(part) ? hidden.filter((item) => item !== part) : [...hidden, part])} />{part_labels[part]}</label>)}</div></div>
      <div className="semantic-paints">{["back", "edge", "paper", "ink", "front", "highlight"].map((role) => <span key={role}><i style={{ background: surface_paint(role as "front", "core") }} />{role}</span>)}</div><details><summary>当前帧节点 JSON</summary><pre>{JSON.stringify({ id: selected, time, nodes }, null, 2)}</pre></details><details><summary>同源定义源码</summary><pre>{__ICON_SOURCES__[selected]}</pre></details>
    </details>
    <details><summary>设计规则与验证工具</summary><p>外轮廓始终闭合，顶底尖稳定；四肩与内嵌倒三角协调舒展，再自然归位。960ms一次，不拆片、不执行业务操作。</p><Button onClick={() => set_mounted(!mounted)}>{mounted ? "卸载样例" : "挂载样例"}</Button></details>
    <details className="legacy-studies"><summary>历史研究 · 未验收，不是当前母版</summary><div className="family-grid">{icon_definitions.filter((item) => !definitions.some((core) => core.id === item.id)).map((item) => <div key={item.id}><StudyFrame definition={item} /><small>{item.label}</small></div>)}</div></details>
    <footer>原创母版试验；未替换生产 Desktop。姿态变化不表示业务已完成。</footer>
  </main>;
}
