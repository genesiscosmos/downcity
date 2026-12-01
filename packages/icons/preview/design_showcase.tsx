/** 规范优先的样例展：真实控件、共同时钟与原尺寸，不伪装完整Desktop或生产迁移。 */
import { useEffect, useState } from "react";
import { Button } from "../../ui/src/components/button";
import { Item, ItemMedia, ItemContent, ItemTitle, ItemActions } from "../../ui/src/components/item";
import { Button as DesktopButton } from "../../../../private/apps/desktop/src/renderer/components/ui/button";
import { icon_tokens, evaluate_icon, resolve_paint, default_motion } from "@downcity/icons";
import { icon_definitions } from "@downcity/icons/registry";
import type { FrameProps, IconTestProps, LifecycleSampleProps } from "./types";
import { FolderIcon, FileIcon, InboxIcon, MessageIcon, TaskCheckIcon, TerminalIcon, SearchIcon, CopyIcon, CheckIcon, ChevronDownIcon, CloseIcon, LoaderIcon } from "@downcity/icons/react";
import { Anatomy } from "./anatomy";
import { use_studio_timeline } from "./use_studio_timeline";
const examples = [FolderIcon, FileIcon, InboxIcon, MessageIcon, TaskCheckIcon, TerminalIcon, SearchIcon, CopyIcon, CheckIcon, ChevronDownIcon, CloseIcon, LoaderIcon];
const sizes = [12, 14, 16, 20, 24];
const key_objects = icon_definitions.filter((definition) => ["folder", "inbox", "message"].includes(definition.id));
/** 只绘制核心求值结果；用于同步的真实静态/中间帧，不拥有第二份path。 */
export function Frame({ definition, time = 0, variant = "outline", size = 24, amplitude = 1 }: FrameProps) {
  const nodes = evaluate_icon(definition, time, variant, { ...(definition.motion ?? default_motion), amplitude });
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={variant === "outline" ? "currentColor" : resolve_paint("edge")} strokeWidth={icon_tokens.stroke.boundary} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{nodes.map((node) => <path key={node.key} data-node={node.key} data-part={node.part} d={node.d} fill={resolve_paint(node.fill)} opacity={node.opacity} stroke={node.no_stroke ? "none" : resolve_paint(node.stroke)} strokeWidth={node.stroke_width} />)}</svg>;
}
function LifecycleSample({ Component, name }: LifecycleSampleProps) {
  const [active, set_active] = useState(false);
  return <DesktopButton aria-label={name} onPointerEnter={() => set_active(true)} onPointerLeave={() => set_active(false)}><Component motion="auto" active={active} />{name}</DesktopButton>;
}
function IconTest({ definition }: IconTestProps) {
  const duration = definition.motion?.duration ?? icon_tokens.motion.interaction_duration;
  const timeline = use_studio_timeline(duration);
  const label = timeline.reduced ? "点击看动作帧" : "点击播放";
  return <div className="icon-test" data-test-icon={definition.id} data-time={timeline.time} data-playing={timeline.playing}>
    <Button variant="outline" className="icon-test-button" aria-label={`测试${definition.label}`} onClick={() => { if (timeline.reduced) timeline.seek(timeline.time === 0 ? 0.5 : 0); else timeline.replay(); }}><Frame definition={definition} time={timeline.time} variant={definition.layered ? "layered" : "outline"} size={32} /></Button>
    <span>{definition.label}</span><small>{label}</small>
  </div>;
}
export function DesignShowcase() {
  const [theme, set_theme] = useState("downcity");
  const [dark, set_dark] = useState(false);
  const [active, set_active] = useState(false);
  const [focused, set_focused] = useState(false);
  const [open, set_open] = useState(false);
  const [running, set_running] = useState(false);
  const [revision, set_revision] = useState(0);
  const [mounted, set_mounted] = useState(true);
  const [copied, set_copied] = useState(false);
  const [accent, set_accent] = useState("#5676c7");
  const [advanced, set_advanced] = useState(false);
  const timeline = use_studio_timeline(icon_tokens.motion.interaction_duration);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.style.colorScheme = dark ? "dark" : "light";
  }, [theme, dark]);
  async function copy_example() {
    try { await navigator.clipboard.writeText("import { FolderIcon } from '@downcity/icons/react/folder';"); set_copied(true); }
    catch { set_copied(false); }
  }
  return <main style={{ "--icon-accent": accent } as React.CSSProperties}>
    <header className="preview-intro"><span className="eyebrow">DOWNCITY / ICON LANGUAGE · 01</span><h1>交到手里的事，都有回应。</h1><p>同一座工作台上的小物件：准备、接住、回应，再安定下来。</p><div className="principles"><span>24网格 · 1.75轮廓</span><span>实体前后层 · 精细边线</span><span>{icon_tokens.motion.interaction_duration}ms · 稳定锚点</span></div></header>
    <div className="display-controls"><label>主题 <select value={theme} onChange={(event) => set_theme(event.target.value)}>{["downcity", "graph", "mono", "code"].map((item) => <option key={item}>{item}</option>)}</select></label><label><input type="checkbox" checked={dark} onChange={(event) => set_dark(event.target.checked)} /> 深色</label><label>同一强调色 <input aria-label="展示强调色" type="color" value={accent} onChange={(event) => set_accent(event.target.value)} /></label><span>样例，不替换生产界面</span></div>
    <section aria-label="点击测试12图标"><div className="section-heading"><h2>点一下，试试。</h2><span>十二个动作 · 再点重播 · 仅为图形演示</span></div><div className="test-grid">{icon_definitions.map((definition) => <IconTest key={definition.id} definition={definition} />)}</div></section>
    <details className="secondary-family"><summary>24px轮廓整组</summary><div className="family-grid">{examples.map((Component, index) => <div key={index} data-family={icon_definitions[index].id}><Component style={{ width: 24, height: 24 }} /><code>{icon_definitions[index].id}</code></div>)}</div></details>
    <section aria-label="统一动作对照"><div className="section-heading"><div><span className="eyebrow">01 / 结构决定动作</span><h2>腾出位置，接住，再回应。</h2></div><span>三图共用一条时间轴 · {Math.round(timeline.time * 100)}%</span></div>
      <div className="objects key-comparison">{key_objects.map((definition) => <div key={definition.id} className="key-object" data-object={definition.id}><div className="object-pair"><div><Frame definition={definition} variant="layered" /><small>静止</small></div><div><Frame definition={definition} variant="layered" time={timeline.time} /><small>交互</small></div><div><Frame definition={definition} time={timeline.time} /><small>轮廓</small></div></div><h3>{definition.label}</h3><p>{definition.id === "folder" ? "前板先松开，资料随后探出来。" : definition.id === "message" ? "先听一下，气泡回应，文字再跟上。" : "纸张先悬停，盘沿接住重量，随后安定。"}</p></div>)}</div>
      <div className="shared-playback"><Button variant="outline" disabled={timeline.reduced} onClick={timeline.playing ? timeline.pause : timeline.play}>{timeline.playing ? "暂停整组" : "统一播放"}</Button><Button variant="ghost" onClick={() => timeline.seek(0)}>回到静止</Button><label>共同时间 <input aria-label="共同时间" type="range" min="0" max="1" step="0.001" value={timeline.time} onChange={(event) => timeline.seek(Number(event.target.value))} /></label></div>
      {timeline.reduced ? <p role="status">已减少动态效果，仍可手动查看各帧。</p> : null}
      <details className="frame-details"><summary>五帧检查 · 原尺寸24px</summary><div className="frame-sheet">{key_objects.map((definition) => <div className="frame-strip" key={definition.id}><code>{definition.id}</code>{[0, .25, .5, .75, 1].map((time) => <span key={time} data-frame={`${definition.id}-${time}`}><Frame definition={definition} time={time} variant="layered" /><small>{time * 100}%</small></span>)}</div>)}</div></details>
    </section>
    <section aria-label="真实控件"><div className="section-heading"><div><span className="eyebrow">02 / 在操作里判断</span><h2>不改变按钮，验证图标</h2></div><span>真实Desktop Button / 共享UI Button</span></div><div className="controls">
      <DesktopButton data-testid="folder-trigger" onPointerEnter={() => set_active(true)} onPointerLeave={() => set_active(false)} onFocus={(event) => set_focused(event.currentTarget.matches(":focus-visible"))} onBlur={() => set_focused(false)} onClick={() => set_open(!open)} aria-expanded={open}><FolderIcon motion="auto" active={active || focused} state={open ? "open" : "rest"} /> 项目 <ChevronDownIcon motion="auto" active={open} /></DesktopButton>
      <DesktopButton size="icon" aria-label="关闭预览操作" data-testid="close-button"><CloseIcon /></DesktopButton><DesktopButton disabled aria-label="不可用的搜索"><SearchIcon /></DesktopButton>
      <Button variant="outline" onClick={copy_example}>{copied ? <CheckIcon /> : <CopyIcon />}{copied ? "已复制" : "复制导入语句"}</Button>
      <Button variant="outline" data-testid="running" onClick={() => set_running(!running)} aria-pressed={running}><LoaderIcon motion="auto" running={running} />{running ? "停止" : "模拟运行"}</Button>
    </div><div className="context-examples"><div className="entry-sample" aria-label="侧栏入口样例"><DesktopButton size="sidebar" actived><FolderIcon />项目文件</DesktopButton><DesktopButton size="sidebar"><InboxIcon />收件箱</DesktopButton><DesktopButton size="sidebar"><MessageIcon />对话</DesktopButton></div><div className="action-sample" aria-label="菜单式动作组"><DesktopButton size="full"><FileIcon />新建文件</DesktopButton><DesktopButton size="full"><TerminalIcon />打开终端</DesktopButton><DesktopButton size="full" onClick={copy_example}><CopyIcon />复制导入语句</DesktopButton></div><Item size="sm" className="task-sample"><ItemMedia><TaskCheckIcon /></ItemMedia><ItemContent><ItemTitle>整理图标规范与小尺寸使用方式</ItemTitle></ItemContent><ItemActions><span className="task-status">{running ? "进行中" : "待处理"}</span></ItemActions></Item></div><p className="quiet-note" role="status">文件夹：{open ? "展开" : "收起"} · 任务：{running ? "进行中" : "未运行"}。操作仅控制样例。</p></section>
    <section aria-label="尺寸对照"><div className="section-heading"><div><span className="eyebrow">03 / 小尺寸</span><h2>在真正使用的大小里看</h2></div><span>同一几何，不逐图补CSS</span></div><div className="size-grid"><span>图标</span>{sizes.map((size) => <span key={size}>{size}px</span>)}{examples.map((Component, index) => <div className="icon-row" key={index} data-icon={icon_definitions[index].id}><code>{icon_definitions[index].id}</code>{sizes.map((size) => <span key={size}><Component style={{ width: size, height: size }} /></span>)}</div>)}</div><div className="layered-sizes">{icon_definitions.map((definition) => <div key={definition.id}><code>{definition.id}</code>{sizes.map((size) => <Frame key={size} definition={definition} size={size} variant="layered" />)}</div>)}</div></section>
    <details className="story-details"><summary>这套小物件的故事与规则</summary><p>现有产品故事：让Agent持续工作，承接真实任务，把任务变成文件与结果。这里没有新增官方居民或虚构城市设定。</p><p>创作解释：认真办事、有回应的小物件。共同语法是短准备→主要行动→部件跟随→有限安定；同一种材料和重量，不是同一像素抖动。准备与跟随归共享token，锚点仍归物体。</p></details>
    <section className="token-section"><div className="section-heading"><h2>统一的是规则，不是位移</h2><span>最小语义变量</span></div><div className="token-grid"><div><h3>体系变量</h3><p>boundary {icon_tokens.stroke.boundary} / detail {icon_tokens.stroke.detail}<br />interaction {icon_tokens.motion.interaction_duration}ms / running {icon_tokens.motion.running_duration}ms</p><div className="semantic-paints">{["back", "edge", "paper", "ink", "front", "highlight"].map((paint) => <span key={paint}><i style={{ background: resolve_paint(paint as "back") }} />{paint}</span>)}</div></div><div><h3>消费方式</h3><p>颜色继承currentColor；尺寸由现有控件决定。可覆盖--icon-front等表面角色，不新增主题。</p><p>暂不加场景preset：默认轮廓与显式layered已够用。</p></div><div><h3>图标私有</h3><p>开2.5、接3.2、递0.72：同一力度分别校准。锚点、控制点和遮挡归图形，不是消费API。</p></div></div></section>
    <details className="advanced-details" onToggle={(event) => set_advanced(event.currentTarget.open)}><summary>结构、源码与高级调校 <span>按需查看 · 本地草稿</span></summary>{advanced ? <Anatomy /> : null}</details>
    <details className="advanced-details"><summary>工程生命周期样例</summary><div className="controls"><Button variant="ghost" data-testid="replay" onClick={() => set_revision(revision + 1)}><CopyIcon motion="auto" play_key={revision} />单次动作</Button><Button variant="ghost" onClick={() => set_mounted(!mounted)}>{mounted ? "卸载样例" : "挂载样例"}</Button></div>{mounted ? <div data-testid="motion-samples" className="motion-row">{examples.map((Component, index) => <LifecycleSample key={index} Component={Component} name={icon_definitions[index].id} />)}</div> : null}</details>
    <footer>首批设计样例 · 审美待验收 · 无生产替换</footer>
  </main>;
}
