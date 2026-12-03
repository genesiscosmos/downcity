"use client";
/**
 * 可嵌入的图形编辑会话。控件与配色来自 @downcity/ui，作品色板独立于界面主题。
 * 各模式拥有独立撤销栈；指针取消、模式切换与失去捕获都会放弃临时手势。
 * 种子选择与语句编辑分开提交，下载只读取已提交图形；不读取 URL 或修改宿主全局样式。
 */
import {useRef as use_ref, useState as use_state, type PointerEvent as ReactPointerEvent} from "react";
import {Button, Input} from "@downcity/ui";
import {gallery_for} from "../../gallery/gallery";
import {INK, SWATCHES} from "../../gallery/colors";
import {create_editor_state, commit_scene, undo_scene, begin_gesture, move_gesture, end_gesture, cancel_gesture, visible_shapes} from "../../editor/model";
import {scene_from_prompt} from "../../editor/generate";
import {hit_board, top_hit} from "../../editor/hit";
import {scene_to_svg, svg_to_png, save_blob} from "../../editor/export";
import type {EditorProps} from "../../types/react_editor";
import type {EditorState, Tool} from "../../types/editor";
import type {GalleryParams} from "../../types/gallery";
import type {Mode, Pt} from "../../types/geometry";
import {Scene} from "./scene";
import {PinSelect} from "./pin_select";
const TOOLS = [{id: "fill", label: "填色"}, {id: "brush", label: "笔"}, {id: "erase", label: "擦除"}, {id: "line", label: "线"}, {id: "arc", label: "弧"}] as const;

export function Editor({initial_seed, initial_mode = "avatar", initial_params = {}, on_change, className}: EditorProps) {
  const [mode, set_mode] = use_state<Mode>(initial_mode);
  const [scenes, set_scenes] = use_state<Record<Mode, EditorState>>(() => {
    const initial = {avatar: create_editor_state("avatar"), icon: create_editor_state("icon")};
    if (initial_seed !== undefined) initial[initial_mode] = create_editor_state(initial_mode, gallery_for(initial_mode).generate(initial_seed, initial_params));
    return initial;
  });
  const scenes_ref = use_ref(scenes);
  const pointer_id = use_ref<number | null>(null);
  const root_ref = use_ref<HTMLElement>(null);
  const [tool, set_tool] = use_state<Tool>("fill");
  const [color, set_color] = use_state<string>(INK);
  const [weight, set_weight] = use_state(16);
  const [seed, set_seed] = use_state(initial_seed ?? "");
  const [pins, set_pins] = use_state<GalleryParams>(initial_params);
  const [prompt, set_prompt] = use_state("");
  const [error, set_error] = use_state("");
  const [exporting, set_exporting] = use_state(false);
  const state = scenes[mode], rendered = visible_shapes(state), catalog = gallery_for(mode);

  function update(next: EditorState, notify = false) {
    const value = {...scenes_ref.current, [next.mode]: next};
    scenes_ref.current = value;
    set_scenes(value);
    if (notify) on_change?.(structuredClone(next.shapes), next.mode);
  }
  function undo() { update(undo_scene(scenes_ref.current[mode]), true); }
  function switch_mode(next: Mode) {
    update(cancel_gesture(scenes_ref.current[mode]));
    pointer_id.current = null;
    set_mode(next); set_pins({}); set_error("");
    on_change?.(structuredClone(scenes_ref.current[next].shapes), next);
  }
  function generate(random = false) {
    try {
      update(commit_scene(scenes_ref.current[mode], catalog.generate(random ? "" : seed, pins)), true);
      set_error("");
    } catch (failure) { set_error(failure instanceof Error ? failure.message : "无法生成图形"); }
  }
  function apply_prompt() {
    if (!prompt.trim()) return;
    try {
      const current = scenes_ref.current[mode];
      update(commit_scene(current, scene_from_prompt(prompt, mode, current.shapes, current.history.length)), true);
      set_error("");
    } catch (failure) { set_error(failure instanceof Error ? failure.message : "无法应用语句"); }
  }
  function local_point(event: ReactPointerEvent<SVGSVGElement>): Pt | null {
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) return null;
    const point = event.currentTarget.createSVGPoint();
    point.x = event.clientX; point.y = event.clientY;
    const mapped = point.matrixTransform(matrix.inverse());
    return Number.isFinite(mapped.x) && Number.isFinite(mapped.y) ? [mapped.x, mapped.y] : null;
  }
  function pointer_down(event: ReactPointerEvent<SVGSVGElement>) {
    if (!event.isPrimary || event.button !== 0 || pointer_id.current !== null) return;
    const point = local_point(event);
    if (!point || !hit_board(mode, point)) return;
    event.preventDefault();
    root_ref.current?.focus({preventScroll: true});
    event.currentTarget.setPointerCapture(event.pointerId);
    pointer_id.current = event.pointerId;
    update(begin_gesture(scenes_ref.current[mode], tool, point, color, weight, top_hit));
  }
  function pointer_move(event: ReactPointerEvent<SVGSVGElement>) {
    if (pointer_id.current !== event.pointerId) return;
    const point = local_point(event);
    if (point) update(move_gesture(scenes_ref.current[mode], point, top_hit));
  }
  function pointer_up(event: ReactPointerEvent<SVGSVGElement>) {
    if (pointer_id.current !== event.pointerId) return;
    pointer_move(event);
    const current = scenes_ref.current[mode];
    const next = end_gesture(current, top_hit);
    pointer_id.current = null;
    update(next, next.shapes !== current.shapes);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }
  function pointer_cancel() {
    pointer_id.current = null;
    update(cancel_gesture(scenes_ref.current[mode]));
  }
  async function download(kind: "svg" | "png") {
    if (exporting) return;
    set_exporting(true); set_error("");
    try {
      const svg = scene_to_svg(mode, scenes_ref.current[mode].shapes);
      const blob = kind === "svg" ? new Blob([svg], {type: "image/svg+xml"}) : await svg_to_png(svg);
      save_blob(blob, `downcity-${mode}.${kind}`);
    } catch (failure) { set_error(failure instanceof Error ? failure.message : "无法导出图形"); }
    finally { set_exporting(false); }
  }
  return <section ref={root_ref} tabIndex={0} aria-label="图形编辑器" className={`flex flex-col gap-6 bg-background p-6 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring ${className ?? ""}`} onKeyDown={event => {
    const target = event.target as HTMLElement;
    if (target.closest("input, textarea, [contenteditable=true]")) return;
    if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === "z") { event.preventDefault(); event.stopPropagation(); undo(); }
  }}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex gap-1" aria-label="画布用途">{(["avatar", "icon"] as const).map(value => <Button key={value} aria-pressed={mode === value} variant={mode === value ? "default" : "ghost"} onClick={() => switch_mode(value)}>{value === "avatar" ? "头像" : "创作图标"}</Button>)}</div>
      <div className="flex gap-2"><Button variant="ghost" disabled={!state.history.length && !state.gesture} onClick={undo}>撤销</Button><Button variant="ghost" onClick={() => update(commit_scene(scenes_ref.current[mode], []), true)}>清空</Button><Button variant="outline" disabled={exporting || !state.shapes.length} onClick={() => download("svg")}>SVG</Button><Button variant="outline" disabled={exporting || !state.shapes.length} onClick={() => download("png")}>PNG</Button></div>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      {TOOLS.map(item => <Button key={item.id} variant={tool === item.id ? "default" : "ghost"} aria-pressed={tool === item.id} onClick={() => set_tool(item.id)}>{item.label}</Button>)}
      <div className="flex items-center gap-1" aria-label="画作颜色">{SWATCHES.map(value => <Button key={value} size="icon" variant="ghost" aria-label={`颜色 ${value}`} aria-pressed={color === value} onClick={() => set_color(value)}><span className="size-4 rounded-full border border-border" style={{backgroundColor: value, outline: color === value ? "2px solid var(--ring)" : undefined, outlineOffset: 2}}/></Button>)}</div>
      <div className="flex gap-1" aria-label="线宽">{[8, 16, 28].map(value => <Button key={value} variant={weight === value ? "default" : "ghost"} aria-label={`线宽 ${value}`} aria-pressed={weight === value} onClick={() => set_weight(value)}>{value === 8 ? "细" : value === 16 ? "中" : "粗"}</Button>)}</div>
    </div>
    <div className="flex flex-wrap items-center justify-center gap-12">
      <div className="aspect-square w-full max-w-[422px]"><Scene mode={mode} shapes={rendered} aria-label="绘图画布" className="block touch-none select-none" style={{cursor: tool === "erase" ? "cell" : "crosshair"}} onPointerDown={pointer_down} onPointerMove={pointer_move} onPointerUp={pointer_up} onPointerCancel={pointer_cancel} onLostPointerCapture={() => { if (pointer_id.current !== null) pointer_cancel(); }}/></div>
      <div className="flex items-end gap-6" aria-label="尺寸预览"><div className="flex flex-col gap-3"><span className="text-xs text-muted-foreground">小</span><div className="size-12"><Scene mode={mode} shapes={rendered} aria-label="小尺寸预览"/></div></div><div className="flex flex-col gap-3"><span className="text-xs text-muted-foreground">大</span><div className="size-28"><Scene mode={mode} shapes={rendered} aria-label="大尺寸预览"/></div></div></div>
    </div>
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2"><Input className="min-w-32 flex-1" aria-label="生成种子" placeholder="名字或种子" value={seed} onChange={event => set_seed(event.target.value)} onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) generate(); }}/><PinSelect label="主体" names={catalog.shape_names} value={pins.shape ?? ""} on_change={value => set_pins({...pins, shape: value})}/><PinSelect label="装饰" names={catalog.mark_names} value={pins.mark ?? ""} on_change={value => set_pins({...pins, mark: value})}/><PinSelect label="配色" names={catalog.palette_names} value={pins.palette ?? ""} on_change={value => set_pins({...pins, palette: value})}/><Button variant="outline" onClick={() => generate(true)}>随机</Button><Button onClick={() => generate()}>生成</Button></div>
      <div className="flex items-center gap-2"><Input className="min-w-0 flex-1" aria-label="编辑语句" placeholder="小船 / 再大一点 / 往下一点" value={prompt} onChange={event => set_prompt(event.target.value)} onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) apply_prompt(); }}/><Button variant="outline" onClick={apply_prompt} disabled={!prompt.trim()}>应用语句</Button></div>
      <div role="status" aria-live="polite" className="text-xs text-muted-foreground">{error || (exporting ? "正在导出…" : "点击填色，拖动切分色面 · ⌘ / Ctrl Z 撤销")}</div>
    </div>
  </section>;
}
