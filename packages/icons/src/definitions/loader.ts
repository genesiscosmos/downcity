/** 运行环：保留7.5半径与开放角，固定中心/恒定面积，唯一允许的业务运行循环。 */
import type { IconDefinition } from "../types/definition";
import { default_motion } from "../core/motion";
import { icon_tokens } from "../core/design_tokens";
import { symbol_nodes } from "../core/material";
export const loader_definition: IconDefinition = {
  id: "loader", label: "进行中", layered: true,
  continuous: true,
  // 持续相位一周仍为原有一秒；不对循环角速度应用部件缓动。
  motion: { ...default_motion, duration: icon_tokens.motion.running_duration },
  draw: ({ progress, variant }) => symbol_nodes("arc", (() => { const a = progress * Math.PI * 2; const x = (r: number) => +(12 + 7.5 * Math.cos(r)).toFixed(4); const y = (r: number) => +(12 + 7.5 * Math.sin(r)).toFixed(4); return `M${x(a)} ${y(a)} A7.5 7.5 0 1 1 ${x(a + Math.PI * 1.55)} ${y(a + Math.PI * 1.55)}`; })(), variant),
};
