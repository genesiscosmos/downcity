/**
 * Downcity 官方风格头像入口。
 * 复用画廊中的几何人物与配色；只返回可编辑数据和 SVG，不加载 React 或浏览器适配。
 */
import { gallery } from "../gallery/gallery";
import { scene_to_svg } from "../core/scene_svg";
import type { Shape } from "../types/shapes";
import type { AvatarSvgOptions } from "../types/avatar";

export type { AvatarSvgOptions } from "../types/avatar";
export type { Shape } from "../types/shapes";

/** 非空种子确定性生成；省略、空串或纯空白种子随机生成。 */
function generate(seed = ""): Shape[] {
  return gallery.generate(seed);
}

/** 导出带圆角画布的独立 SVG；默认 1024 像素，不改变输入图形。 */
function to_svg(shapes: readonly Shape[], options: AvatarSvgOptions = {}): string {
  return scene_to_svg("avatar", shapes, options.size ?? 1024);
}

/** 官方头像的最小公共 API；生成与导出都不调用模型或网络。 */
export const avatar = Object.freeze({ generate, to_svg });
