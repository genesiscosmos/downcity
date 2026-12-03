/**
 * 场景 SVG 序列化与浏览器 PNG/下载适配。
 * SVG 在无 DOM 环境可用；PNG 使用 Canvas，所有临时对象 URL 在成功与失败后释放。
 */
import {board_path, board_size} from "../gallery/geometry";
import {CREAM, UI_INK} from "../gallery/colors";
import type {Mode} from "../types/geometry";
import type {Shape} from "../types/shapes";
function escape_attribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
export function scene_to_svg(mode: Mode, shapes: Shape[], pixel_width = 1024): string {
  validate_size(pixel_width);
  const box = board_size(mode), frame = board_path(mode);
  const body = shapes.map(shape => {
    const attributes = {d: shape.d, fill: shape.fill ?? "none", stroke: shape.stroke, "stroke-width": shape.stroke_width, "fill-rule": shape.fill_rule, "stroke-linecap": shape.cap ?? "round", "stroke-linejoin": "round"};
    return `<path ${Object.entries(attributes).filter(([, value]) => value !== undefined).map(([key, value]) => `${key}="${escape_attribute(String(value))}"`).join(" ")}/>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${pixel_width}" height="${pixel_width}" viewBox="0 0 ${box.w} ${box.h}"><defs><clipPath id="chamber"><path d="${frame}"/></clipPath></defs><g clip-path="url(#chamber)"><rect width="${box.w}" height="${box.h}" fill="${CREAM}"/>${body}</g><path d="${frame}" fill="none" stroke="${UI_INK}" stroke-width="2.25" stroke-linejoin="round"/></svg>`;
}
export async function svg_to_png(svg: string, width = 1024, height = width): Promise<Blob> {
  validate_size(width); validate_size(height);
  const url = URL.createObjectURL(new Blob([svg], {type: "image/svg+xml;charset=utf-8"}));
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("无法读取 SVG 图像"));
      image.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("浏览器不支持 Canvas 2D");
    context.drawImage(image, 0, 0, width, height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("无法生成 PNG")), "image/png"));
  } finally { URL.revokeObjectURL(url); }
}
export function save_blob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url; link.download = filename;
  document.body.append(link);
  try { link.click(); } finally {
    link.remove();
    // 下一任务释放，保证浏览器已取得下载资源。
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
function validate_size(value: number): void {
  if (!Number.isInteger(value) || value < 1 || value > 8192) throw new RangeError("导出尺寸必须为 1–8192 的整数");
}
