/** 会话：上下错位的双方话语，通过固定的上下文接点往来；不把会话画成邮件。 */
import type { IconDefinition } from "../types/definition";
import { core_motion, core_transfer, core_number as n, core_tokens as token } from "../core/core_motion";
export const session_definition: IconDefinition = {
  id: "session", label: "会话", layered: true, materials: "core", view_box: [0, 0, 24, 24], motion: core_motion, motion_cycle: true,
  draw: ({ times, amplitude, variant }) => {
    const outgoing = core_transfer(times.back, amplitude), reply = core_transfer(times.front, amplitude, .09);
    const a = n(3 + outgoing * 3), b = n(10 - reply * 3);
    // 两块单元保持分开的纵向车道，尾角方向不同；不是两张无语义叠卡。
    const first = `M${n(a + 1.5)} 3.5 H${n(a + 9.5)} Q${n(a + 11)} 3.5 ${n(a + 11)} 5 V9 Q${n(a + 11)} 10.5 ${n(a + 9.5)} 10.5 H${n(a + 4)} L${n(a + 1.5)} 12.5 V10.5 Q${a} 10.5 ${a} 9 V5 Q${a} 3.5 ${n(a + 1.5)} 3.5 Z`;
    const second = `M${n(b + 1.5)} 12 H${n(b + 9.5)} Q${n(b + 11)} 12 ${n(b + 11)} 13.5 V17.5 Q${n(b + 11)} 19 ${n(b + 9.5)} 19 V21 L${n(b + 7)} 19 H${n(b + 1.5)} Q${b} 19 ${b} 17.5 V13.5 Q${b} 12 ${n(b + 1.5)} 12 Z`;
    const outline = variant === "outline";
    return [
      { key: "context", part: "back", tag: "path", d: "M4 15 V17.5 Q4 19 5.5 19 H7", stroke: outline ? "currentColor" : "back", stroke_width: token.content },
      { key: "outgoing", part: "content", tag: "path", d: first, ...(outline ? {} : { surface: "paper" as const, stroke: "edge" as const, shadow: true }), stroke_width: outline ? token.boundary : token.edge },
      { key: "outgoing-line", part: "content", tag: "path", d: `M${n(a + 3)} 7 H${n(a + 7.5)}`, stroke: outline ? "currentColor" : "ink", stroke_width: token.content },
      { key: "reply", part: "front", tag: "path", d: second, ...(outline ? {} : { surface: "front" as const, stroke: "edge" as const, shadow: true }), stroke_width: outline ? token.boundary : token.edge },
      { key: "reply-line", part: "front", tag: "path", d: `M${n(b + 3)} 15.5 H${n(b + 7.5)}`, stroke: outline ? "currentColor" : "ink", stroke_width: token.content },
    ];
  },
};
