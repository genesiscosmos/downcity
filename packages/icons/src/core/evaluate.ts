/** 纯帧求值与边界验证；两种输出共用此处，不维护第二份 path。 */
import type { IconDefinition, IconNode, IconVariant } from "../types/definition";
import type { MotionSpec } from "../types/motion";
import { default_motion, evaluate_motion } from "./motion";
import { resolve_paint } from "./paint";

export function evaluate_icon(definition: IconDefinition, progress = 0, variant: IconVariant = "outline", motion_spec: MotionSpec = definition.motion ?? default_motion): readonly IconNode[] {
  if (!Number.isFinite(progress)) throw new TypeError("图标进度必须为有限数");
  if (variant !== "outline" && variant !== "layered") throw new TypeError("未知图标外观");
  if (variant === "layered" && !definition.layered) throw new TypeError(`${definition.id} 不支持 layered`);
  const frame = evaluate_motion(motion_spec, progress);
  const nodes = definition.draw({ ...frame, progress: definition.continuous ? progress : frame.progress, variant });
  const keys = new Set<string>();
  for (const node of nodes) {
    if (node.tag !== "path" || keys.has(node.key)) throw new TypeError("图标节点必须为唯一 path");
    keys.add(node.key);
    // 仅接收 SVG path 命令及有限数值字符，不接收 markup / URL / 事件属性。
    if (!node.d || !/^[MmLlHhVvCcSsQqTtAaZz\d\s.,+eE-]+$/.test(node.d) || /NaN|Infinity/.test(node.d)) throw new TypeError("无效图标路径");
    resolve_paint(node.fill);
    resolve_paint(node.stroke);
    if (node.stroke_width !== undefined && (!Number.isFinite(node.stroke_width) || node.stroke_width < 0 || node.stroke_width > 4)) throw new TypeError("无效线重");
    if (node.part !== undefined && !["back", "content", "front", "detail"].includes(node.part)) throw new TypeError("未知图层角色");
    if (node.opacity !== undefined && (!Number.isFinite(node.opacity) || node.opacity < 0 || node.opacity > 1)) throw new TypeError("无效透明度");
  }
  return nodes;
}

