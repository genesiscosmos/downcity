/**
 * 内置 Context 和 Agent 的数据契约。业务返回类型与调用方声明共用同一份结构。
 * 这里只描述成功回执的 data，不把错误详情混入成功结果。
 */
import type { BlockJsonObject } from "@/block/index.js";
import { z } from "zod";
import type { WorkspaceSandboxMount } from "@downcity/type/shell";
import { model_reference_schema } from "../block/builtin/model-reference.js";

/** 在注册时检查生成的声明可由 JSON 完整表示，不对业务返回值重复解析。 */
export function result_schema(schema: z.ZodType): BlockJsonObject {
  return z.record(z.string(), z.json()).parse(z.toJSONSchema(schema));
}

/** 只描述挂载的公开路径与读写模式。 */
const mount = z.strictObject({
  /** 宿主路径。 */ host_path: z.string(),
  /** 沙箱内路径。 */ sandbox_path: z.string(),
  /** 生效的读写模式。 */ mode: z.enum(["ro", "rw"]),
}) satisfies z.ZodType<WorkspaceSandboxMount>;

/** `env.get` 返回的当前执行环境。 */
export const env_schema = z.strictObject({
  /** 当前 Agent 标识。 */
  agent_id: z.string(),
  /** 当前 Agent 用户可见名称。 */
  agent_name: z.string(),
  /** 当前 Session 标识；无会话场景为 null。 */
  session_id: z.string().nullable(),
  /** 当前 Turn 标识；无会话场景为 null。 */
  turn_id: z.string().nullable(),
  /** 当前 Workspace 标识；无项目会话时为 null。 */
  workspace_id: z.string().nullable(),
  /** 当前 Workspace 用户可见名称；无项目会话时为 null。 */
  workspace_name: z.string().nullable(),
  /** 当前 Workspace 的宿主绝对路径；无项目会话时为 null。 */
  workspace_path: z.string().nullable(),
  /** 当前 Agent 默认模型标识；未配置为 null。 */
  model_id: z.string().nullable(),
  /** 运行时参考时区，IANA 名称。 */
  timezone: z.string(),
  /** 本次查询时刻，带时区的 ISO8601 字符串。 */
  now: z.string(),
  /** 当前本地日期，YYYY-MM-DD，便于直接使用。 */
  current_date: z.string(),
});
export type CityToolEnv = Readonly<z.infer<typeof env_schema>>;

/** `sandbox.get` 返回的当前沙箱事实。 */
export const sandbox_schema = z.strictObject({
  /** 当前 Workspace 是否提供命令执行能力。 */
  available: z.boolean(),
  /** 执行后端标识，例如 native；不可用时为 null。 */
  backend: z.string().nullable(),
  /** 沙箱实例标识，用于跨进程定位同一个 Sandbox；不可用时为 null。 */
  sandbox_id: z.string().nullable(),
  /** 沙箱内的工作目录；不可用时为 null。 */
  workdir: z.string().nullable(),
  /** 当前语义授权给沙箱的宿主目录；不枚举后端派生的系统规则。 */
  mounts: z.array(mount).readonly(),
  /** 当前生效的出网策略；不可用时为 null。 */
  network: z.enum(["allow", "deny"]).nullable(),
  /** 当前生效的读取范围模型；不可用时为 null。 */
  read_scope: z.enum(["host", "mounts"]).nullable(),
  /** 当前允许写入的宿主根路径；不可用时为空数组。 */
  writable_roots: z.array(z.string()).readonly(),
  /** 当前强制拒绝读取的宿主路径；不可用时为空数组。 */
  denied_read_paths: z.array(z.string()).readonly(),
  /** 明确重开的精确读取路径，优先于父目录读取排除，不开放子树或写权限。 */
  allowed_read_paths: z.array(z.string()).readonly(),
  /** 强制不可写的子树，优先于可写根；不可用时为空数组。 */
  denied_write_paths: z.array(z.string()).readonly(),
  /** 当前生效策略的稳定摘要，用于审计还原与变更比对；不可用时为 null。 */
  policy_digest: z.string().nullable(),
  /** 沙箱状态是否跨轮持久。 */
  persistent: z.boolean(),
});
export type CityToolSandbox = Readonly<z.infer<typeof sandbox_schema>>;

/** `sandbox.explain_path` 的路径判定结果码。 */
const path_reason = z.enum([
  /** 请求的意图在生效边界内。 */
  "allowed",
  /** 路径在 Workspace 与授权目录之外。 */
  "outside_workspace",
  /** 路径命中强制读取排除列表。 */
  "read_denied",
  /** 路径可读但不在写入白名单内。 */
  "write_denied",
  /** 路径本身非法。 */
  "invalid_path",
]);
export type CityToolPathReasonCode = z.infer<typeof path_reason>;

/** `sandbox.explain_path` 支持的访问意图。 */
const path_intent = z.enum(["read", "write"]);
export type CityToolPathIntent = z.infer<typeof path_intent>;

/** `sandbox.explain_path` 返回的路径判定结果。 */
export const path_explanation_schema = z.strictObject({
  /** 是否允许该意图的访问。 */
  allowed: z.boolean(),
  /** 归一化后的宿主绝对路径；输入为沙箱内路径时会先映射回宿主路径。 */
  resolved_path: z.string(),
  /** 请求判定的访问意图。 */
  intent: path_intent,
  /** 允许访问时给出它落在哪个挂载点内，否则为 null。 */
  matched_mount: mount.nullable(),
  /** 机器可读判定结果码。 */
  reason_code: path_reason,
  /** 给模型看的一句话解释。 */
  reason: z.string(),
});
export type CityToolPathExplanation = Readonly<z.infer<typeof path_explanation_schema>>;

/** `workspaces.list` 与 `workspaces.get` 返回的单个 Workspace 摘要。 */
export const workspace_summary_schema = z.strictObject({
  /** Workspace 标识。 */
  workspace_id: z.string(),
  /** Workspace 用户可见名称。 */
  name: z.string(),
  /** Workspace 的宿主绝对路径。 */
  path: z.string(),
  /** 是否是当前 Session 所在的 Workspace。 */
  is_current: z.boolean(),
});
export type CityToolWorkspaceSummary = Readonly<z.infer<typeof workspace_summary_schema>>;

/** `agent.list` 与 `agent.create` 返回的单个 Agent 摘要。 */
export const agent_summary_schema = z.strictObject({
  /** Agent 可选身份与角色列表，供语义发现选择协作对象。 */
  role: z.array(z.string()).optional(),
  /** Agent 对外职责简介，用于选择协作对象。 */
  description: z.string(),
  /** Agent 标识。 */
  agent_id: z.string(),
  /** Agent 用户可见名称。 */
  name: z.string(),
  /** Agent 默认模型的结构化来源与原始标识；未配置为 null。 */
  model: model_reference_schema.nullable(),
  /** 是否是当前正在运行的 Agent。 */
  is_current: z.boolean(),
});
export type CityToolAgentSummary = Readonly<z.infer<typeof agent_summary_schema>>;

/** `usage.get` 支持的查询范围。 */
export type CityToolUsageScope = "today" | "month" | "total";
