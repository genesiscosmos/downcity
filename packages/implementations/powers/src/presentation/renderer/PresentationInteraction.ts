/**
 * Presentation 的统一交互门禁：宿主生成/提交状态与 OpenUI streaming 状态合并。
 * 不保存图形或表单数据；所有动作继续使用当前 Renderer 的同一个 store。
 */
import { createContext, useContext } from "react";
import { useIsStreaming } from "@openuidev/react-lang";

/** 宿主负责设置提交等待态；图形组件和目录适配器共同消费。 */
export const PresentationInteractionContext = createContext(false);

/** 显式禁用非原生控件，避免依赖 fieldset 对 SVG 等节点无效的隐式行为。 */
export function use_presentation_disabled(): boolean {
  const blocked = useContext(PresentationInteractionContext);
  const streaming = useIsStreaming();
  return blocked || streaming;
}
