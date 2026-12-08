/**
 * 场景 SVG 序列化与浏览器 PNG/下载适配。
 * SVG 在无 DOM 环境可用；PNG 使用 Canvas，所有临时对象 URL 在成功与失败后释放。
 */
import { validate_size } from "../core/scene_svg";
export { scene_to_svg } from "../core/scene_svg";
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
