/**
 * City 自有 Block 的浏览器安全 Renderer 注册表。
 * 以稳定 block_id 注册 activity-only 或其他 UI Renderer；不得导入后端 Block 实现。
 * Shell 与 Session 提供按需详情，其他 Block 提供自身单行语义，宿主无须增加工具分支。
 */
import { SESSION_INPUT_RENDERER } from "./renderer/SessionInput.js";
import { SHELL_INPUT_RENDERER } from "./renderer/ShellInput.js";
import type { BlockRendererDefinition } from "./types/BlockRenderer.js";
import { SHELL_ACTIVITY_RENDERER } from "./renderer/ShellActivity.js";
import { SESSION_ACTIVITY_RENDERER } from "./renderer/SessionActivity.js";
import { CONTEXT_ACTIVITY_RENDERER, AI_ACTIVITY_RENDERER, AGENT_ACTIVITY_RENDERER } from "./renderer/BuiltinActivity.js";

/** City 自有 Block ID 到 Renderer 的静态映射，与可安装 Block registry 使用同一契约。 */
export const CITY_BLOCK_RENDERERS: Readonly<Record<string, BlockRendererDefinition>> = {
  shell: { input: SHELL_INPUT_RENDERER, activity: SHELL_ACTIVITY_RENDERER },
  session: { input: SESSION_INPUT_RENDERER, activity: SESSION_ACTIVITY_RENDERER },
  context: { activity: CONTEXT_ACTIVITY_RENDERER },
  ai: { activity: AI_ACTIVITY_RENDERER },
  agent: { activity: AGENT_ACTIVITY_RENDERER },
};
