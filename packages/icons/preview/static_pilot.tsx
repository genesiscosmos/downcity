/** v1静态样例：公开组件用于预览，纯定义用于结构检查；选择不等于业务操作。 */
import { useEffect, useState } from "react";
import { Button } from "../../ui/src/components/button";
import { Button as DesktopButton } from "../../../../private/apps/desktop/src/renderer/components/ui/button";
import { FolderIcon, SearchIcon, MessageIcon } from "@downcity/icons/react";
import { folder_definition } from "@downcity/icons/definitions/folder";
import { search_definition } from "@downcity/icons/definitions/search";
import { message_definition } from "@downcity/icons/definitions/message";
import { evaluate_icon, surface_paint, static_tokens } from "@downcity/icons";
import { icon_definitions } from "@downcity/icons/registry";
import { StudyFrame } from "./study";
import type { StaticPilotItem } from "./types";
declare const __ICON_SOURCES__: Record<string, string>;
const items: StaticPilotItem[] = [
  { definition: folder_definition, Component: FolderIcon, description: "标签后片＋前袋。没有额外纸页。" },
  { definition: search_definition, Component: SearchIcon, description: "一个圆镜环、一根短柄。" },
  { definition: message_definition, Component: MessageIcon, description: "一个话语主体，两条必要信息线。" },
];
const sizes = [14, 16, 20, 24, 32];
const swatches = [{ name: "中明蓝", color: "#557ea4" }, { name: "浅杏", color: "#d2ae69" }, { name: "低饱和", color: "#7d8589" }];
export function StaticPilot() {
  const [dark, set_dark] = useState(false);
  const [accent, set_accent] = useState(swatches[0].color);
  const [selected, set_selected] = useState("folder");
  const [variant, set_variant] = useState<"outline" | "layered">("layered");
  const item = items.find((entry) => entry.definition.id === selected)!;
  useEffect(() => { document.documentElement.dataset.theme = "downcity"; document.documentElement.classList.toggle("dark", dark); }, [dark]);
  const select = (id: string, appearance: "outline" | "layered") => { set_selected(id); set_variant(appearance); };
  return <main className="study-page static-pilot" style={{ "--icon-accent": accent, "--icon-edge": !dark && accent === "#d2ae69" ? "color-mix(in srgb, currentColor 76%, black)" : undefined } as React.CSSProperties}>
    <header className="preview-intro"><span className="eyebrow">DOWNCITY ICONS / V1 STATIC</span><h1>先把静态做好。</h1><p>文件夹、搜索、对话。先比较形状和材质，本轮不播放动画。</p></header>
    <div className="display-controls"><label><input type="checkbox" checked={dark} onChange={(event) => set_dark(event.target.checked)} />深色</label><div className="pilot-swatches" role="group" aria-label="强调色对照">{swatches.map((swatch) => <button type="button" key={swatch.color} aria-pressed={accent === swatch.color} onClick={() => set_accent(swatch.color)}><i style={{ background: swatch.color }} />{swatch.name}</button>)}</div><label>自定义<input type="color" aria-label="自定义强调色" value={accent} onChange={(event) => set_accent(event.target.value)} /></label></div>
    <section className="pilot-family" aria-label="三枚静态图标">{items.map(({ definition, Component, description }) => <div key={definition.id} data-pilot={definition.id} className="pilot-card"><h2>{definition.label}</h2><div className="pilot-pair">{(["outline", "layered"] as const).map((appearance) => <div key={appearance} style={{ color: appearance === "outline" ? "var(--foreground)" : undefined }}><Button variant="outline" className="icon-test-button" aria-label={`查看${definition.label}${appearance === "outline" ? "轮廓" : "材质"}`} aria-pressed={selected === definition.id && variant === appearance} onClick={() => select(definition.id, appearance)}><Component variant={appearance} style={{ width: 32, height: 32 }} /></Button><small>{appearance === "outline" ? "Outline" : "Material"}</small></div>)}</div><p>{description}</p></div>)}</section>
    <p className="pilot-selection" role="status">当前选择：{item.definition.label} · {variant === "outline" ? "轮廓" : "材质"}。点击按钮仅选择查看。{!dark && accent === "#d2ae69" ? " 浅杏在浅底使用边界角色覆盖，避免边缘过淡。" : ""}</p>
    <section aria-label="原生尺寸对照"><div className="section-heading"><h2>真实尺寸</h2><span>相同尺寸比较，不用放大图替代小图</span></div><div className="pilot-size-table"><span>图标</span>{sizes.map((size) => <span key={size}>{size}px</span>)}{items.flatMap(({ definition, Component }) => (["outline", "layered"] as const).map((appearance) => <div className="pilot-size-row" key={`${definition.id}-${appearance}`} style={{ color: appearance === "outline" ? "var(--foreground)" : undefined }}><span>{definition.label}<small>{appearance === "outline" ? "轮廓" : "材质"}</small></span>{sizes.map((size) => <span key={size}><Component variant={appearance} style={{ width: size, height: size }} /></span>)}</div>))}</div></section>
    <section><div className="section-heading"><h2>现有控件</h2><span>图标继承宿主，不改按钮尺寸</span></div><div className="pilot-contexts"><div><small>Desktop 行内 · 14px图标</small><DesktopButton onClick={() => select("folder", "outline")}><FolderIcon />项目文件</DesktopButton><DesktopButton size="icon" aria-label="选择搜索图标" onClick={() => select("search", "outline")}><SearchIcon /></DesktopButton><DesktopButton disabled><MessageIcon />不可用</DesktopButton></div><div><small>Desktop 侧栏按钮 · 16px图标</small><DesktopButton size="sidebar" onClick={() => select("message", "outline")}><MessageIcon />新对话</DesktopButton></div><div><small>共享 UI · Material</small><Button variant="outline" onClick={() => select("folder", "layered")}><FolderIcon variant="layered" style={{ color: accent }} />文件夹</Button></div></div></section>
    <details className="study-inspector"><summary>所选图标的结构与真实源码</summary><div className="study-anatomy" style={{ color: variant === "outline" ? "var(--foreground)" : accent }}><item.Component variant={variant} style={{ width: 64, height: 64 }} /><p>{item.description}</p></div><div className="semantic-paints">{["back", "front", "paper", "edge", "ink", "highlight"].map((role) => <span key={role}><i style={{ background: surface_paint(role as "front", "core") }} />{role}</span>)}</div><p>色板是可用角色，不要求每枚全部使用；这些样例没有额外亮边。</p><details><summary>节点 JSON</summary><pre>{JSON.stringify(evaluate_icon(item.definition, 0, variant), null, 2)}</pre></details><details><summary>同源定义源码</summary><pre>{__ICON_SOURCES__[selected]}</pre></details></details>
    <details><summary>本轮基线与范围</summary><pre className="pilot-tokens">{JSON.stringify(static_tokens, null, 2)}</pre><p>三枚均为静态定义。静止造型通过后，才讨论动作原因与前后姿态；未扩大图标库，也未替换生产 Desktop。</p></details>
    <details className="legacy-studies"><summary>历史图形研究 · 未验收</summary><div className="family-grid">{icon_definitions.filter((definition) => !items.some((entry) => entry.definition.id === definition.id)).map((definition) => <div key={definition.id}><StudyFrame definition={definition} /><small>{definition.label}</small></div>)}</div></details>
    <footer>当前仅验收静态母版。材质与小尺寸仍需人工判断，不以测试通过代替审美。</footer>
  </main>;
}
