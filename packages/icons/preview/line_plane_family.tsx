/** 一线一面首批五枚：真实公开组件与定义，静态选择不执行业务，也不引入动画时钟。 */
import { useEffect, useState } from "react";
import { FolderIcon, SearchIcon, MessageIcon, FileIcon, InboxIcon } from "@downcity/icons/react";
import { folder_definition } from "@downcity/icons/definitions/folder";
import { search_definition } from "@downcity/icons/definitions/search";
import { message_definition } from "@downcity/icons/definitions/message";
import { file_definition } from "@downcity/icons/definitions/file";
import { inbox_definition } from "@downcity/icons/definitions/inbox";
import { evaluate_icon } from "@downcity/icons";
declare const __ICON_SOURCES__: Record<string, string>;
const items = [
  { definition: folder_definition, Component: FolderIcon },
  { definition: search_definition, Component: SearchIcon },
  { definition: message_definition, Component: MessageIcon },
  { definition: file_definition, Component: FileIcon },
  { definition: inbox_definition, Component: InboxIcon },
];
const sizes = [14, 16, 24, 32];
export function LinePlaneFamily() {
  const [dark, set_dark] = useState(false);
  const [accent, set_accent] = useState("#596273");
  const [selected, set_selected] = useState("folder");
  const current = items.find((item) => item.definition.id === selected)!;
  useEffect(() => { document.documentElement.dataset.theme = "downcity"; document.documentElement.classList.toggle("dark", dark); }, [dark]);
  return <main className="line-plane-family" style={{ "--icon-accent": accent } as React.CSSProperties}>
    <header><span className="eyebrow">DOWNCITY ICONS</span><h1>一条线，一块色面。</h1><p>首批五枚 · 1.25 线重 · 清晰的内嵌留白</p></header>
    <div className="folder-controls"><label><input type="checkbox" checked={dark} onChange={(event) => set_dark(event.target.checked)} />深色</label><label>强调色<input aria-label="强调色" type="color" value={accent} onChange={(event) => set_accent(event.target.value)} /></label></div>
    <section className="line-plane-cards" aria-label="线面家族">{items.map(({ definition, Component }) => <div data-family={definition.id} key={definition.id}><button type="button" aria-label={`查看${definition.label}`} aria-pressed={definition.id === selected} onClick={() => set_selected(definition.id)}><Component variant="layered" style={{ width: 48, height: 48 }} /></button><span>{definition.label}</span></div>)}</section>
    <p className="line-plane-status" role="status">已选择：{current.definition.label}。仅查看静态结构。</p>
    <section aria-label="真实尺寸" className="line-plane-sizes"><h2>真实尺寸</h2><div className="line-plane-table"><span />{sizes.map((size) => <span key={size}>{size}px</span>)}{items.map(({ definition, Component }) => <div className="line-plane-size-row" key={definition.id}><span>{definition.label}</span>{sizes.map((size) => <span key={size}><Component variant="layered" style={{ width: size, height: size }} /></span>)}</div>)}</div></section>
    <details className="line-plane-outline"><summary>单色轮廓对照</summary><div>{items.map(({ definition, Component }) => <span key={definition.id}><Component style={{ width: 24, height: 24 }} /><small>{definition.label}</small></span>)}</div></details>
    <details className="folder-source"><summary>所选图标的真实结构与源码</summary><p>彩色版只有一条连续主轮廓和一个不透明色面；不把多条断线藏进一个path。搜索以同一条线连接镜环与短柄。</p><pre>{JSON.stringify(evaluate_icon(current.definition, 0, "layered"), null, 2)}</pre><pre>{__ICON_SOURCES__[selected]}</pre></details>
    <footer>仅静态样例，不播放动画。文件夹保留已确认图形，其他四枚待整组审视。</footer>
  </main>;
}
