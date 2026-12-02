/** 单枚文件夹静态对照；新版走公开组件，旧版是精修前同源导出的冻结快照。 */
import { useEffect, useState } from "react";
import { FolderIcon } from "@downcity/icons/react/folder";
import { evaluate_icon } from "@downcity/icons";
import { folder_definition } from "@downcity/icons/definitions/folder";
declare const __FOLDER_BEFORE__: string;
declare const __ICON_SOURCES__: Record<string, string>;
const sizes = [14, 16, 24, 32];
export function FolderReview() {
  const [dark, set_dark] = useState(false);
  const [accent, set_accent] = useState("#596273");
  useEffect(() => { document.documentElement.dataset.theme = "downcity"; document.documentElement.classList.toggle("dark", dark); }, [dark]);
  return <main className="folder-review" style={{ "--folder-accent": accent } as React.CSSProperties}>
    <header><span className="eyebrow">DOWNCITY / FOLDER</span><h1>一条线，一块色面。</h1><p>保留平行与 offset，删去内部结构线。</p></header>
    <div className="folder-controls"><label><input type="checkbox" checked={dark} onChange={(event) => set_dark(event.target.checked)} />深色</label><label>同一强调色<input aria-label="强调色" type="color" value={accent} onChange={(event) => set_accent(event.target.value)} /></label></div>
    <section className="folder-comparison" aria-label="文件夹前后对照">
      <div data-folder="before"><span>上一版 · 多段结构线</span><div className="folder-stage" dangerouslySetInnerHTML={{ __html: __FOLDER_BEFORE__ }} /><p>多个转折与断点</p></div>
      <div data-folder="after"><span>本次 · 一线一面</span><div className="folder-stage"><FolderIcon variant="layered" style={{ width: 80, height: 80 }} /></div><p>连续外轮廓＋内嵌色面</p></div>
    </section>
    <section className="folder-real-sizes" aria-label="真实尺寸"><h2>实际使用大小</h2><div>{sizes.map((size) => <span key={size}><FolderIcon variant="layered" style={{ width: size, height: size }} /><small>{size}px</small></span>)}</div><div className="folder-outline">{sizes.map((size) => <span key={size}><FolderIcon style={{ width: size, height: size }} /><small>{size}px · 轮廓</small></span>)}</div></section>
    <details className="folder-source"><summary>真实结构与源码</summary><p>前片左右与底部相对后片内收2单位，侧壁平行、圆角随内嵌收小。只有一条连续的闭合外轮廓线和一块前片色面。没有内部线、白亮线、渐变、阴影或附加装饰。</p><pre>{JSON.stringify(evaluate_icon(folder_definition, 0, "layered"), null, 2)}</pre><pre>{__ICON_SOURCES__.folder}</pre></details>
    <footer>本次只改文件夹，其他图标未动。风格仍待验收。</footer>
  </main>;
}
