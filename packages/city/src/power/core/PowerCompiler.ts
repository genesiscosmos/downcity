/** City 编译声明式 Power 为模型工具与 Session 检查点；不改变模块实例或资源归属。 */
import {
  define_agent_tool,
  type ActionResult,
  type AgentTool,
  type EffectHook,
  type GuardHook,
  type JsonObject,
  type JsonValue,
  type PipelineHook,
  type SessionSystemBlock,
  type ToolCallContext,
  type ToolHookSet,
} from "@downcity/type";
import { z } from "zod";
import { SESSION_HOOK_POINTS } from "@downcity/type";
import type { PowerRuntimeRecord } from "../types/PowerRuntimeRecord.js";
import type { PowerRuntimeHost } from "../types/PowerCallSite.js";
import type {
  PowerActionReadView,
  PowerActions,
  PowerDefinition,
} from "../types/PowerRuntime.js";
import type { PowerToolInput, PowerToolResult } from "../types/PowerTool.js";
import { power_tool_input_schema } from "../tool/PowerToolSchemas.js";
import { execute_power_action } from "./PowerActionExecution.js";
import { assert_public_execution_input } from "./PowerPrivateValues.js";

/** 取描述文本首行，用于工具描述中的动作摘要。 */
function first_line(text: string | undefined): string {
  return String(text || "").trim().split("\n")[0].trim();
}

/** 判断值是否为普通 JSON 对象。 */
function to_json_object(value: unknown): JsonObject | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as JsonObject;
}

/** 构造一次工具调用的失败结果。 */
function failure_result(
  power_name: string,
  action: string | null,
  message: string,
): ActionResult<PowerToolResult> {
  return {
    output: { success: false, power: power_name, action, message, error: message },
    messages: [],
  };
}

/** 编译为模型侧工具；没有动作时返回 null，不产生空壳工具。 */
export function compile_power_tool(record: PowerRuntimeRecord, host: PowerRuntimeHost): AgentTool | null {
  const { power } = record;
  const power_name = String(power.name || "").trim();
  if (!power_name) return null;
  if (Object.keys(power.actions || {}).length === 0) return null;
  return define_agent_tool<PowerToolInput>({
    description: describe_tool(power),
    is_available: context => !record.retired && !session_denial(power, context.session_kind),
    input_schema: power_tool_input_schema,
    // 预算由注册的 Action 决定，模型输入仅选择动作，业务结果不能声明豁免。
    result_budget: (input) => input && typeof input.action === "string"
      ? power.actions?.[input.action]?.result_budget ?? "default" : "default",
    execute: async (input: PowerToolInput, call_context: ToolCallContext) =>
      await record.use(() => invoke_tool(power, host, call_context, input)),
  });
}

/** 编译为按检查点索引的处理器集合。 */
export function compile_session_hooks(record: PowerRuntimeRecord, host: PowerRuntimeHost): ToolHookSet {
  const { power } = record;
  const power_name = String(power.name || "").trim();
  const pipeline: Record<string, readonly PipelineHook[]> = {};
  const guard: Record<string, readonly GuardHook[]> = {};
  const effect: Record<string, readonly EffectHook[]> = {};
  if (!power_name) return Object.freeze({ pipeline, guard, effect });

  // system() 并入 system_context 检查点：Power 只有一个位置写 system 内容，
  // 不再需要判断「静态说明写 system() 还是 pipeline」。
  if (typeof power.system === "function") {
    const handler = create_system_handler(power, host);
    pipeline[SESSION_HOOK_POINTS.system_context] = [(value, context) => record.use(() => handler(value, context))];
  }

  for (const [point_name, handlers] of Object.entries(power.session_hooks?.pipeline ?? {})) {
    const compiled = handlers.map((handler): PipelineHook =>
      async (value, call_context: ToolCallContext) =>
        await record.use(() => handler({
          context: host.context_for(power_name, call_context),
          value,
          power: power_name,
        })));
    pipeline[point_name] = [...(pipeline[point_name] ?? []), ...compiled];
  }

  for (const [point_name, handlers] of Object.entries(power.session_hooks?.guard ?? {})) {
    const compiled = handlers.map((handler): GuardHook =>
      async (value, call_context: ToolCallContext) => {
        await record.use(() => handler({
          context: host.context_for(power_name, call_context),
          value,
          power: power_name,
        }));
      });
    guard[point_name] = [...(guard[point_name] ?? []), ...compiled];
  }

  for (const [point_name, handlers] of Object.entries(power.session_hooks?.effect ?? {})) {
    const compiled = handlers.map((handler): EffectHook => {
      if (point_name === SESSION_HOOK_POINTS.turn_committed && !handler.handler_id?.trim()) {
        throw new Error(`Power ${power_name} completion handlers require a stable handler_id`);
      }
      return Object.assign(async (value: JsonValue, call_context: ToolCallContext) => {
        await record.use(() => handler({
          context: host.context_for(power_name, call_context),
          value,
          power: power_name,
        }));
      }, { handler_id: `power:${power_name}:${handler.handler_id ?? point_name}` });
    });
    effect[point_name] = [...(effect[point_name] ?? []), ...compiled];
  }

  return Object.freeze({
    pipeline: Object.freeze(pipeline),
    guard: Object.freeze(guard),
    effect: Object.freeze(effect),
  });
}

/**
 * 派生模型侧工具描述。
 *
 * 关键点（中文）：只列动作 id 与一行摘要，参数 schema 留给省略 action 的
 * 索引响应，避免每个动作的完整 schema 常驻工具描述。
 */
function describe_tool(power: PowerDefinition): string {
  const title = String(power.title || power.name || "").trim();
  const description = String(power.description || "").trim();
  const actions = Object.entries(power.actions || {}).sort(([left], [right]) =>
    left.localeCompare(right),
  );
  const header = description || title || `Power "${power.name}".`;
  if (actions.length === 0) return header;
  return [
    header,
    "",
    "Actions (omit \"action\" to list them with their input schema):",
    ...actions.map(([action_id, action]) => `- ${action_id}: ${first_line(action.description)}`),
  ].join("\n");
}

/** 把 `system()` 编译为 system_context 处理器。 */
function create_system_handler(power: PowerDefinition, host: PowerRuntimeHost): PipelineHook {
  const power_name = String(power.name || "").trim();
  return async (value, call_context: ToolCallContext) => {
    const context = host.context_for(power_name, call_context);
    if (typeof power.availability === "function") {
      const availability = await power.availability(context);
      if (!availability.available) return value;
    }
    const text = String(
      await power.system?.(context, context.snapshot) ?? "",
    ).trim();
    if (!text) return value;
    const current = value as { blocks?: SessionSystemBlock[] };
    return {
      ...(value as Record<string, unknown>),
      blocks: [
        ...(Array.isArray(current.blocks) ? current.blocks : []),
        { source: "power", name: power_name, content: text } satisfies SessionSystemBlock,
      ],
    } as unknown as JsonValue;
  };
}

/**
 * 执行一次工具调用。
 *
 * 关键点（中文）
 * - 省略 action 时返回动作索引，成功语义与索引调用一致。
 * - 环境组装交给容器运行时端口；本方法只做协议适配。
 * - 失败永远返回结果而不是抛错，保证模型能看到可读边界说明。
 */
async function invoke_tool(
  power: PowerDefinition,
  host: PowerRuntimeHost,
  call_context: ToolCallContext,
  input: PowerToolInput,
): Promise<ActionResult<PowerToolResult>> {
  try {
    if (power.name !== "shell") assert_public_execution_input(input, call_context.interactions);
  } catch {
    return failure_result(power.name, "", "Private input is not supported by City Power execution yet; the call was blocked before execution.");
  }
  const power_name = String(power.name || "").trim();
  const action_id = typeof input?.action === "string" ? input.action.trim() : "";
  const denied = session_denial(power, call_context.session_kind);
  if (denied) return failure_result(power_name, action_id || null, denied);
  const args = to_json_object(input?.args ?? {}) ?? {};

  if (!action_id) {
    return {
      output: {
        success: true,
        power: power_name,
        action: null,
        message: `${Object.keys(power.actions || {}).length} action(s) available on power "${power_name}"`,
        data: build_index_data(power),
      },
      messages: [],
    };
  }

  const action = power.actions && Object.hasOwn(power.actions, action_id) ? power.actions[action_id] : undefined;
  if (!action) {
    return failure_result(
      power_name,
      action_id,
      `Power "${power_name}" does not implement action "${action_id}"`,
    );
  }

  try {
    const result = await execute_power_action({
      host,
      power_name,
      action_name: action_id,
      action,
      payload: args as JsonValue,
      site: call_context,
    });
    return {
      output: {
        success: result.success,
        power: power_name,
        action: action_id,
        message:
          String(result.message || result.error || "").trim() ||
          (result.success ? "power action completed" : "power action failed"),
        ...(result.error ? { error: result.error } : {}),
        ...(result.data === undefined
          ? {}
          : {
              data: to_json_object(result.data) || {
                kind: "json",
                value: result.data as JsonValue,
              },
            }),
      },
      messages: result.messages || [],
    };
  } catch (error) {
    return failure_result(power_name, action_id, String(error));
  }
}

/** 构造省略 action 时返回的动作索引。 */
function build_index_data(power: PowerDefinition): JsonObject {
  const actions = Object.entries(power.actions || {})
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([action_id, action]) => to_action_summary(action_id, action));
  return {
    power: power.name,
    title: String(power.title || power.name || "").trim(),
    description: String(power.description || "").trim(),
    actions: actions.map((action) => ({
      action: action.name,
      description: action.description,
      access: action.access,
      returns: action.returns,
      has_input_schema: action.has_input_schema,
      ...(action.input_schema ? { input_schema: action.input_schema } : {}),
    })),
  };
}

/** 把一个 action 定义投影为索引条目。 */
export function to_action_summary(
  action_id: string,
  action: NonNullable<PowerActions>[string],
): PowerActionReadView {
  return {
    name: action_id,
    description: String(action.description || "").trim(),
    access: action.access === "write" ? "write" : "read",
    approval: action.approval ?? false,
    returns: String(action.returns || "").trim(),
    has_input_schema: Boolean(action.input_schema),
    ...(action.input_schema?.json_schema
      ? { input_schema: action.input_schema.json_schema }
      : {}),
    ...(action.examples ? { examples: action.examples } : {}),
    has_command: Boolean(action.command),
    has_api: Boolean(action.api),
  };
}

/** 会话用途限制同时适用于工具目录、索引和主动调用。 */
export function session_denial(power: PowerDefinition, kind?: string): string | undefined {
  const blocked = power.blocked_session_kinds;
  return kind && blocked && Object.hasOwn(blocked, kind) ? blocked[kind] : undefined;
}

/** 装载前校验实际 JS 导出，保证能力目录不会因错拼字段或无效检查点而部分发布。 */
export function validate_power_definition(power: PowerDefinition): void {
  const invalid = (key: string): never => { throw new Error(`Invalid Power declaration: ${power.name}.${key}`); };
  for (const key of ["hooks", "compile_tool", "compile_hooks"]) if (key in power) invalid(key);
  for (const key of ["system", "initialize", "dispose", "availability"] as const) {
    if (power[key] !== undefined && typeof power[key] !== "function") invalid(key);
  }
  for (const group of ["actions", "watches", "session_hooks", "blocked_session_kinds"] as const) {
    const value = power[group];
    if (value !== undefined && (!value || typeof value !== "object" || Array.isArray(value))) invalid(group);
  }
  for (const [key, action] of Object.entries(power.actions ?? {})) {
    if (!key || key.trim() !== key || typeof action?.execute !== "function") invalid(`actions.${key}`);
    if (action.approval !== undefined && ![true, false, "always"].includes(action.approval)) invalid(`actions.${key}.approval`);
  }
  const schema = z.record(z.string(), z.json());
  for (const [key, watch] of Object.entries(power.watches ?? {})) {
    if (!key || key.trim() !== key || Object.hasOwn(power.actions ?? {}, key)
      || typeof watch?.start !== "function" || typeof watch.description !== "string"
      || !schema.safeParse(watch.input).success || !schema.safeParse(watch.output).success) invalid(`watches.${key}`);
  }
  for (const [kind, reason] of Object.entries(power.blocked_session_kinds ?? {})) {
    if (!kind.trim() || typeof reason !== "string" || !reason.trim()) invalid(`blocked_session_kinds.${kind}`);
  }
  for (const [group, points] of Object.entries(power.session_hooks ?? {})) {
    if (!["pipeline", "guard", "effect"].includes(group) || !points || typeof points !== "object" || Array.isArray(points)) invalid(group);
    for (const [key, handlers] of Object.entries(points)) {
      if (!Array.isArray(handlers) || handlers.some(handler => typeof handler !== "function")) invalid(`${group}.${key}`);
    }
  }
  const ids = new Set<string>();
  for (const handler of power.session_hooks?.effect?.[SESSION_HOOK_POINTS.turn_committed] ?? []) {
    const id = handler.handler_id?.trim();
    if (!id || ids.has(id)) throw new Error(`Power ${power.name} completion handlers require a unique stable handler_id`);
    ids.add(id);
  }
}
