/** 隔离 Block 的持久声明、版本和受限读取端口。所有外部输入和存储恢复共用同一校验。 */
import type { WorkerActionManifest } from "../WorkerModule.js";
import { createHash } from "node:crypto";
import { resources, binding } from "./ProjectResources.js";
import { z } from "zod";
import type { BlockContext, BlockJsonObject, BlockJsonValue } from "../../block/index.js";

/** 共享注册名称，依赖权限按实际执行实例校验。 */
export const project_id = z.string().regex(/^(?!constructor$)[a-z][a-z0-9_-]{0,63}$/u);
export const version = z.string().regex(/^[a-f0-9]{64}$/u);
export const dependency = z.strictObject({
  block: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/u),
  action: z.string().regex(/^[a-z][a-z0-9_.-]{0,95}$/u),
});
const legacy_definition = z.strictObject({
  id: project_id,
  description: z.string().trim().min(1).max(512),
  reads: z.array(dependency).max(8),
  code: z.string().min(1).max(16384),
  instruction: z.string().trim().min(1).max(4096).optional(),
});
/** 交给模型的指令从已审批定义读取，程序只能交接数据，不能用外部消息构造指令。 */
export const result_schema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("done"), value: z.json() }),
  z.strictObject({ kind: z.literal("ask"), data: z.json() }),
]);
export const run_input = z.strictObject({ version, data: z.json() });
export const read_input = dependency.extend({ payload: z.json().optional() });
/** 工程只包含可移植文件与审批声明，不接受调用者指定宿主、权限或已编译代码。 */
const action_id = dependency.shape.action;
const native_snapshot = z.strictObject({
  /** npm 生成的完整锁，含所有传递依赖的来源和完整性校验值。 */
  lock: z.string().min(1).max(524288),
  /** 实际安装树的内容摘要。 */
  tree: z.string().regex(/^[a-f0-9]{64}$/u),
});
export type NativeSnapshot = z.infer<typeof native_snapshot>;
/** 仅显式原生提交及原生快照享有大工程额度；文件映射按 UTF-8 JSON 计费。 */
export const native_file = /^(?:index|src\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*)\.ts$/u;
export const native_source_bytes = 2 * 1024 * 1024;
export const native_artifact_bytes = 4 * 1024 * 1024;
const stored_project = z.strictObject({
  name: project_id,
  // 缺省始终是隔离工程，旧审批不能隐式变更为原生授权。
  execution: z.literal("native").optional(),
  resources: resources.optional(),
  files: z.record(z.string().min(1).max(192), z.string().max(native_source_bytes)),
  // 仅历史快照存有工程级授权。新版本的依赖已包含在参与版本计算的源码中。
  reads: z.array(dependency).max(8).optional(),
  instructions: z.record(action_id, z.string().trim().min(1).max(4096)).optional(),
});
function valid_files({ files, execution }: Pick<z.infer<typeof stored_project>, "files"> & { execution?: "native" | "isolated" | undefined }) {
  const native = execution === "native";
  return Object.hasOwn(files, "index.ts") !== Object.hasOwn(files, "src/block.ts")
    && Object.keys(files).length <= (native ? 256 : 24)
    && Buffer.byteLength(JSON.stringify(files)) <= (native ? native_source_bytes : 65536);
}
const entry_error = "Expected one entry: index.ts or legacy src/block.ts; maximum 24 files / 64 KiB, explicit native 256 files / 2 MiB";
const snapshot_schema = stored_project.refine(valid_files, entry_error);
export const project_schema = stored_project.omit({ reads: true }).extend({
  execution: z.enum(["native", "isolated"]).optional().describe("Default-exported Block classes run natively with full Node.js host access. Use isolated for Worker execution."),
}).refine(valid_files, entry_error);
export type ProjectSubmission = z.infer<typeof project_schema>;

/** 按第一个点拆分，保留动作名中的点。合集只供目录与可用性检查，不授予单个动作。 */
export function declared_reads(actions: readonly WorkerActionManifest[]) {
  const keys = new Set<string>();
  for (const action of actions) {
    for (const use of action.uses ?? []) if (use.startsWith("read:")) keys.add(use.slice(5));
  }
  if (keys.size > 8) throw new Error("project_dependency_limit");
  return [...keys].sort().map(key => {
    const dot = key.indexOf(".");
    if (dot < 1) throw new Error(`project_dependency_invalid: ${key}`);
    return dependency.parse({ block: key.slice(0, dot), action: key.slice(dot + 1) });
  });
}
/** 允许由开发者与 Agent 共同维护的文件快照。 */
export type BlockProject = z.infer<typeof snapshot_schema>;
/** Worker 只允许返回业务结果与显式交接意图，消息和指令不接受动态注入。 */
export const action_result = z.strictObject({
  success: z.boolean(), data: z.json().optional(), error: z.string().optional(), message: z.string().optional(),
  handoff: z.literal("ask").optional(),
});

/** 旧记录只在恢复已经审批的版本时使用，管理 API 只接受工程。 */
export const catalog = z.strictObject({
  // 原生实例按安装持有数据，不参与 Records 工程的工作区授权。
  installations: z.record(project_id, z.uuid()).optional(),
  bindings: z.record(project_id, binding).optional(),
  versions: z.array(z.union([
    z.strictObject({ source: legacy_definition, version, author: z.string().min(1) }),
    z.strictObject({ project: snapshot_schema, npm: native_snapshot.optional(), artifact: z.string().min(1).max(native_artifact_bytes).refine(text => Buffer.byteLength(text) <= native_artifact_bytes).optional(), version, author: z.string().min(1) }),
  ])),
  disabled: z.record(project_id, version).default({}),
  active: z.record(project_id, version),
});

/** 历史批准版本的源码，只供恢复。 */
export type LegacySource = z.infer<typeof legacy_definition>;
/** 持久版本和每个 Block 唯一的生效指针。 */
export type ProjectCatalog = z.infer<typeof catalog>;
/** 一份已保存的不可变源码或工程。 */
export type Revision = ProjectCatalog["versions"][number];

/** 名称由工程元数据提供，不从文件或 Action 返回值推断。 */
export function project_name(entry: Revision): string {
  return "project" in entry ? entry.project.name : entry.source.id;
}
/** 传入宿主的唯一调用请求。 */
export type ProjectRead = z.infer<typeof read_input>;
/** 真实调用和样例替身只提供一个 JSON 请求 / 响应接口。 */
export type ReadPort = (request: ProjectRead, signal: AbortSignal) => Promise<BlockJsonValue>;
/** 每次读取均使用真实 Work Session 重新验证身份。 */
export type BindRead = (context: BlockContext, write?: boolean) => Promise<ReadPort>;

function sorted(fields: Record<string, string>) {
  return Object.fromEntries(Object.keys(fields).sort().map(key => [key, fields[key]]));
}

/** 版本摘要和可编辑副本共用同一种字段顺序，避免数据库重排键后误判本地草稿。 */
export function ordered_resources(value: z.infer<typeof resources>) {
  return { records: Object.fromEntries(Object.keys(value.records).sort().map(id => {
    const { schema, key, fields } = value.records[id]!;
    return [id, { schema, key, fields: sorted(fields) }];
  })) };
}

/** 使用固定字段顺序，避免不同存储后端的键排序改变版本。 */
export function project_version(input: BlockProject, artifact?: string, npm?: NativeSnapshot): string {
  const project = snapshot_schema.parse(input);
  if ((project.execution === "native") !== (artifact !== undefined)) throw new Error("project_artifact_mismatch");
  if ((project.execution === "native" && Object.hasOwn(project.files, "package.json")) !== !!npm) throw new Error("project_dependency_mismatch");
  const normalized = project.resources && ordered_resources(project.resources);
  const content = { ...project, resources: normalized, files: sorted(project.files), instructions: sorted(project.instructions ?? {}) };
  return createHash("sha256").update(JSON.stringify(npm ? ["native-npm-v1", content, artifact, npm.lock, npm.tree] : artifact === undefined ? content : ["native-node-v1", content, artifact])).digest("hex");
}

/** 旧记录保持原有序列化顺序和摘要。 */
export function source_version(source: LegacySource): string {
  return createHash("sha256").update(JSON.stringify(legacy_definition.parse(source))).digest("hex");
}

/** 同时向模型目录与实际执行器提供输入约束。 */
export function schema(zod: z.ZodType) {
  return { zod, json_schema: z.toJSONSchema(zod, { io: "input" }) as BlockJsonObject };
}
