"use client";
/** 共享场景 SVG 视图。画布、预览和服务端渲染使用同一图形数据；裁切 ID 在实例间独立。 */
import {forwardRef as forward_ref, useId as use_id} from "react";
import {board_path, board_size} from "../../gallery/geometry";
import {CREAM, UI_INK} from "../../gallery/colors";
import type {SceneProps} from "../../types/react_editor";
export const Scene = forward_ref<SVGSVGElement, SceneProps>(function Scene({mode, shapes, framed = true, ...props}, ref) {
  const clip_id = `scene-${use_id().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const box = board_size(mode), frame = board_path(mode);
  return <svg viewBox={`0 0 ${box.w} ${box.h}`} width="100%" height="100%" role="img" {...props} ref={ref}>
    <defs><clipPath id={clip_id}><path d={frame}/></clipPath></defs>
    <g clipPath={`url(#${clip_id})`}>
      <rect width={box.w} height={box.h} fill={CREAM}/>
      {shapes.map(shape => <path key={shape.id} d={shape.d} fill={shape.fill ?? "none"} fillRule={shape.fill_rule} stroke={shape.stroke} strokeWidth={shape.stroke_width} strokeLinecap={shape.cap ?? "round"} strokeLinejoin="round"/>)}
    </g>
    {framed && <path d={frame} fill="none" stroke={UI_INK} strokeWidth={2.25} strokeLinejoin="round"/>}
  </svg>;
});
