/** Navbar仅为安全排列样例：复用Desktop Button/Dropdown与宽度预算，不连接业务stores。 */
import { useEffect, useState } from "react";
import { Button } from "../../../../private/apps/desktop/src/renderer/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../../../private/apps/desktop/src/renderer/components/ui/dropdown";
import { use_navbar_visible_entries } from "../../../../private/apps/desktop/src/renderer/layouts/use_navbar_visible_entries";
import { PlusIcon, SettingsIcon, MoreIcon } from "@downcity/icons/react";
import { evaluate_icon } from "@downcity/icons";
import { navbar_items, navbar_all } from "./navbar_items";
declare const __ICON_SOURCES__: Record<string, string>;
const sizes = [14, 16, 24, 32];
// 与真实DesktopNavigationItems相同的入口尺寸、间距与主题角色；此处不启动业务导航或选择动画。
const entry_class = "relative inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3 text-xs text-muted-foreground outline-none transition-colors hover:bg-interaction-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring-focus [&_svg]:size-3.5";
export function NavbarShowcase() {
  const [dark, set_dark] = useState(false);
  const [selected, set_selected] = useState("chat");
  const [custom, set_custom] = useState(false);
  const [accent, set_accent] = useState("#596273");
  const { container_ref, measure_ref, visible_count } = use_navbar_visible_entries(navbar_items.map((item) => item.mode));
  const visible = navbar_items.slice(0, visible_count), hidden = navbar_items.slice(visible_count);
  const item = navbar_all.find((entry) => entry.mode === selected)!;
  const select = (mode: string) => set_selected(mode);
  const display_color = custom ? accent : dark ? "#c0c7d2" : "#596273";
  useEffect(() => { document.documentElement.dataset.theme = "downcity"; document.documentElement.classList.toggle("dark", dark); }, [dark]);
  const render_entry = (entry: typeof navbar_items[number]) => <button key={entry.mode} type="button" data-nav-mode={entry.mode} aria-label={`预览${entry.label}`} aria-current={selected === entry.mode ? "page" : undefined} title={entry.label} className={entry_class} style={selected === entry.mode ? { color: "var(--primary-foreground)", backgroundColor: "var(--primary)" } : { color: display_color }} onClick={() => select(entry.mode)}><entry.Component variant="layered" /><span>{entry.label}</span></button>;
  return <main className="navbar-showcase" style={{ "--icon-accent": display_color, "--icon-front": dark ? undefined : "color-mix(in srgb, currentColor 72%, white)" } as React.CSSProperties}>
    <header><span className="eyebrow">DOWNCITY / NAVBAR ICONS</span><h1>完整导航，同一种线面语言。</h1><p>10 个入口，2 个操作符号。一条主线＋一块色面，线重 1.25。</p></header>
    <div className="folder-controls"><label><input type="checkbox" checked={dark} onChange={(event) => set_dark(event.target.checked)} />深色</label><label><input type="checkbox" checked={custom} onChange={(event) => set_custom(event.target.checked)} />自定义强调色</label><input type="color" aria-label="强调色" value={accent} onChange={(event) => { set_accent(event.target.value); set_custom(true); }} /></div>
    <section className="navbar-arrangement" aria-label="导航排列样例"><nav aria-label="导航样例" className="relative isolate flex min-w-0 items-center gap-1">
      <div ref={container_ref} className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">{visible.map(render_entry)}{hidden.length ? <DropdownMenu><DropdownMenuTrigger asChild><button type="button" aria-label="更多导航" className={entry_class} style={{ color: display_color }}><MoreIcon /><span>更多</span></button></DropdownMenuTrigger><DropdownMenuContent align="start">{hidden.map((entry) => <DropdownMenuItem key={entry.mode} onClick={() => select(entry.mode)} style={{ color: display_color, "--icon-front": dark ? undefined : "color-mix(in srgb, currentColor 72%, white)" } as React.CSSProperties}><entry.Component variant="layered" /><span>{entry.label}</span></DropdownMenuItem>)}</DropdownMenuContent></DropdownMenu> : null}</div>
      <Button size="icon" aria-label="预览新增" title="新增" style={{ color: display_color }} onClick={() => select("create_power")}><PlusIcon /></Button><Button size="icon" aria-label="预览设置" title="设置" style={{ color: display_color }} onClick={() => select("me")}><SettingsIcon variant="layered" /></Button>
      {/* 隐藏测量行仍需真实宽度，但不应把单文件窄屏页面撑开。 */}
      <div aria-hidden="true" inert className="pointer-events-none invisible absolute left-0 top-0 h-0 w-0 overflow-hidden"><div ref={measure_ref} className="flex w-max items-center gap-1">{navbar_items.map((entry) => <span data-measure-entry="true" key={entry.mode} className={entry_class}><entry.Component variant="layered" /><span>{entry.label}</span></span>)}<span data-measure-more="true" className={entry_class}><MoreIcon /><span>更多</span></span></div></div>
    </nav><small>复用现有控件与溢出预算，仅切换样例选中，不执行业务。</small></section>
    <section className="navbar-icon-grid" aria-label="完整导航图标">{navbar_all.map((entry) => <div key={entry.mode} data-navbar-icon={entry.definition.id}><button type="button" aria-label={`查看${entry.label}`} aria-pressed={selected === entry.mode} onClick={() => select(entry.mode)}><entry.Component variant="layered" style={{ width: 40, height: 40 }} /></button><span>{entry.label}</span></div>)}</section>
    <p role="status" className="line-plane-status">已选择：{item.label}。{["more", "create_power"].includes(selected) ? "操作符号保持单色，不强加色面。" : "静态一线一面。"}</p>
    <section className="line-plane-sizes"><h2>原生尺寸</h2><div className="line-plane-table"><span />{sizes.map((size) => <span key={size}>{size}px</span>)}{navbar_all.map((entry) => <div key={entry.mode} className="line-plane-size-row"><span>{entry.label}</span>{sizes.map((size) => <span key={size}><entry.Component variant="layered" style={{ width: size, height: size }} /></span>)}</div>)}</div></section>
    <details className="folder-source"><summary>所选图标的结构与源码</summary><p>工作空间用资源工具箱、通知用收件盘、技能用胶囊。更多与新增是简洁操作符号例外。真实Power目录仍由宿主能力与自定义图标决定。</p><pre>{JSON.stringify(evaluate_icon(item.definition, 0, "layered"), null, 2)}</pre><pre>{__ICON_SOURCES__[item.definition.id]}</pre></details>
    <footer>尚未替换生产导航。此处展示官方入口图形，不取代插件或用户图标。</footer>
  </main>;
}
