/**
 * Block Mainview、Config、Agent Profile 与独立视图的 React 契约。
 *
 * Renderer 作为受信任本地 ESM 模块在宿主 React 树中运行。宿主负责注入统一 UI
 * Components 与按界面隔离的 action gateway，Block 不读取宿主内部状态。
 */

import type { BlockRendererDefinition } from "./types/BlockRenderer.js";

/** 保留 Block Renderer 定义的精确类型并返回原对象。 */
export function define_block_renderer(
  renderer: BlockRendererDefinition,
): BlockRendererDefinition {
  const error = get_block_renderer_definition_error(renderer);
  if (error) throw new Error(`Block renderer definition is invalid: ${error}`);
  return renderer;
}

/** 校验受信任本地 Renderer 的 UI 插槽结构；清单能力匹配由宿主另行校验。 */
export function get_block_renderer_definition_error(value: unknown): string | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "default export must be an object";
  const definition = value as BlockRendererDefinition;
  if (Object.keys(value).some((key) => !["mainview", "config", "view", "preview", "activity", "input", "agent_config", "views"].includes(key))) return "unknown renderer capability";
  for (const slot of ["mainview", "config", "view", "preview"] as const) {
    if (definition[slot] !== undefined && typeof definition[slot] !== "function") return `${slot} must be a component or function`;
  }
  const activity = definition.activity;
  if (activity !== undefined) {
    if (!activity || typeof activity !== "object" || Array.isArray(activity)) return "activity must be an object";
    if (typeof activity.describe !== "function") return "activity.describe must be a function";
    if (activity.detail !== undefined && typeof activity.detail !== "function") return "activity.detail must be a component";
  }
  const input = definition.input;
  if (input !== undefined) {
    if (!input || typeof input !== "object" || Array.isArray(input)) return "input must be an object";
    if (typeof input.describe !== "function") return "input.describe must be a function";
    if (input.detail !== undefined && typeof input.detail !== "function") return "input.detail must be a component";
  }
  const agent_config = definition.agent_config;
  if (agent_config !== undefined) {
    if (!agent_config || typeof agent_config !== "object" || Array.isArray(agent_config)) return "agent_config must be an object";
    if (typeof agent_config.id !== "string" || !agent_config.id.trim()) return "agent_config.id must be a non-empty string";
    if (typeof agent_config.label !== "string" || !agent_config.label.trim()) return "agent_config.label must be a non-empty string";
    if (typeof agent_config.component !== "function") return "agent_config.component must be a component";
  }
  const views = definition.views;
  if (views !== undefined) {
    if (!Array.isArray(views)) return "views must be an array";
    const view_ids = new Set<string>();
    for (const view of views) {
      if (!view || typeof view !== "object" || Array.isArray(view)) return "views entries must be objects";
      if (typeof view.id !== "string" || !view.id.trim()) return "views.id must be a non-empty string";
      if (view_ids.has(view.id)) return `views.id must be unique: ${view.id}`;
      view_ids.add(view.id);
      if (view.label !== undefined && typeof view.label !== "string") return "views.label must be a string";
      if (typeof view.component !== "function") return "views.component must be a component";
    }
  }
  if (!definition.mainview && !definition.config && !definition.view && !activity && !input && !agent_config && !views?.length) return "at least one UI capability is required";
  return undefined;
}

export { input_envelope, input_block_id } from "./renderer/Input.js";
export type { BlockInputProps, BlockInputDetailProps, BlockInputRenderer, BlockInputDescription, BlockInputFile } from "./types/BlockInputRenderer.js";
export { CITY_BLOCK_RENDERERS } from "./renderers.js";
export type { BlockActivityProps, BlockActivityDescription, BlockActivityError, BlockActivityRenderer } from "./types/BlockActivityRenderer.js";
export type { BlockActivityResource } from "./types/BlockActivityResource.js";

export type { BlockRendererNotification } from "./types/BlockNotification.js";

export type {
  BlockActionGateway,
  BlockAgentConfigComponent,
  BlockAgentConfigComponentProps,
  BlockAgentConfigDefinition,
  BlockMarkdownRenderRequest,
  BlockViewMessageComponent,
  BlockViewMessageComponentProps,
  BlockConfigComponent,
  BlockConfigComponentProps,
  BlockConfigGateway,
  BlockMainviewComponent,
  BlockMainviewComponentProps,
  BlockOpenViewInput,
  BlockViewComponent,
  BlockViewComponentProps,
  BlockViewDefinition,
  BlockRendererButtonProps,
  BlockRendererCalloutProps,
  BlockRendererCodeBlockProps,
  BlockRendererConfirmInput,
  BlockRendererDefinition,
  BlockRendererEmptyStateProps,
  BlockRendererFieldProps,
  BlockRendererGroupProps,
  BlockRendererInlineProps,
  BlockRendererInputProps,
  BlockRendererItemMenuAction,
  BlockRendererItemMenuProps,
  BlockRendererLinkProps,
  BlockRendererLoadingStateProps,
  BlockRendererMarkdownProps,
  BlockRendererPageProps,
  BlockRendererActivityProps,
  BlockRendererActivityItemProps,
  BlockRendererActivityHeaderProps,
  BlockRendererActivityDetailPanelProps,
  BlockRendererNavigation,
  BlockRendererRowProps,
  BlockRendererSectionProps,
  BlockRendererSelectOption,
  BlockRendererSelectProps,
  BlockRendererModelSelectorProps,
  BlockRendererListItemProps,
  BlockRendererListProps,
  BlockRendererCreateMenuProps,
  BlockRendererListSectionProps,
  BlockRendererListHintProps,
  BlockRendererTreeItemProps,
  BlockRendererStackProps,
  BlockRendererStatusDotProps,
  BlockRendererStatusProps,
  BlockRendererSwitchProps,
  BlockRendererTabItem,
  BlockRendererTabsProps,
  BlockRendererTextareaProps,
  BlockRendererToastInput,
  BlockRendererToolbarProps,
  BlockRendererUi,
  BlockRendererUiComponents,
} from "./types/BlockRenderer.js";

export { shell_send_display } from "./renderer/ShellActivity.js";
export { activity_error_reason, with_activity_error } from "./renderer/ActivityError.js";

export { create_block_ui, block_ui_capabilities, get_block_ui_definition_error, block_ui_definition_identity } from "./BlockUi.js";
export type { BlockUiRegistration, BlockUiOptions, BlockUiHostProps, BlockUiSlot } from "./BlockUi.js";

export { mount_block_ui_styles } from "./BlockUiStyles.js";
