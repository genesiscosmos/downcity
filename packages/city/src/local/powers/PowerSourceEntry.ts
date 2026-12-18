/** 将受信本地模块的具名导出绑定到宿主目录身份；City 只消费规范化的能力声明。 */
import type { PowerActions, PowerDefinition } from "../../power/index.js";
import type { PowerSourceContext, PowerSourceEntry } from "../types/PowerModule.js";
import { validate_power_definition } from "../../power/core/PowerCompiler.js";
import { PowerSourceFailure } from "./PowerSourceError.js";

const exports_allowed = new Set([
  "title", "title_locales", "description", "actions", "watches", "session_hooks", "blocked_session_kinds",
  "initialize", "dispose", "availability", "system", "resolves", "http", "renderers", "agent_resources",
  "agents", "models", "downtowns",
]);

/** 身份仅由目录提供；拒绝默认导出和拼错的字段，防止加载成功但能力静默消失。 */
export function bind_power_source(module: PowerSourceEntry, context: PowerSourceContext): PowerDefinition {
  const unknown = Object.keys(module).filter(key => !exports_allowed.has(key));
  if (unknown.length) throw new PowerSourceFailure("exports_invalid", `Unknown Power exports: ${unknown.join(", ")}`, "load", 2);
  const { agents, models, downtowns, actions, initialize, ...fields } = module;
  if ((initialize !== undefined && typeof initialize !== "function")
    || (fields.title !== undefined && typeof fields.title !== "string")
    || (fields.description !== undefined && typeof fields.description !== "string")) {
    throw new PowerSourceFailure("exports_invalid", "Invalid Power metadata or initialize function", "load", 2);
  }
  if (!Object.keys(module).some(key => !["title", "title_locales", "description"].includes(key))) {
    throw new PowerSourceFailure("exports_empty", "A Power must export capabilities", "load", 2);
  }
  if (actions !== undefined && (!actions || typeof actions !== "object" || Array.isArray(actions))) {
    throw new PowerSourceFailure("exports_invalid", "actions must be an object", "load", 2);
  }
  const normalized: PowerActions = Object.create(null);
  for (const [key, action] of Object.entries(actions ?? {})) {
    normalized[key] = typeof action === "function" ? {
      description: key, access: "write", approval: "always",
      execute: async call => ({ success: true, data: await action(call.input, call.context) }),
    } : action;
  }
  const definition: PowerDefinition = {
    ...fields, name: context.power_id, title: module.title ?? context.power_id,
    description: module.description ?? "", actions: normalized,
    ...(initialize ? { initialize: host => initialize(host, context) } : {}),
  };
  try { validate_power_definition(definition); }
  catch (error) { throw new PowerSourceFailure("exports_invalid", String(error), "load", 2); }
  return definition;
}
