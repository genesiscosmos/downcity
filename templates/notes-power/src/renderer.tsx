/** downcity.desktop.react.v1 入口，导出该协议的 Desktop 插槽定义。 */
import { define_power_renderer } from "@downcity/city/power/react";
import { notes_mainview } from "./notes_views.js";

/** Explicit literal metadata; the host reads this contract without evaluating TSX. */
export const capabilities = { mainview: true, config: false } as const;

export default define_power_renderer({ mainview: notes_mainview });
