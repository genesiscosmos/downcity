/** Worker 工程的静态数据契约。只接受有界的 JSON 字段，主键和调用权限由宿主解析。 */
import { z } from "zod";
import type { WorkerActionManifest } from "../WorkerModule.js";
import type { BlockProject } from "./BlockProject.js";

const name = z.string().regex(/^(?!constructor$|prototype$|then$)[a-z][a-z0-9_]{0,47}$/u);
const fields = {
  string: z.string().max(1024), integer: z.int(), nonnegative_integer: z.int().nonnegative(), boolean: z.boolean(),
};
export const field_map = z.record(name, z.enum(["string", "integer", "nonnegative_integer", "boolean"]))
  .refine(value => Object.keys(value).length <= 32, "Maximum 32 fields");
export type FieldMap = z.infer<typeof field_map>;
export function object_schema(shape: FieldMap) {
  return z.strictObject(Object.fromEntries(Object.entries(shape).map(([key, field]) => [key, fields[field]])));
}
export const collection = z.strictObject({ schema: z.literal(1), key: name, fields: field_map })
  .refine(item => item.fields[item.key] === "string", "Primary key must be a string field");
export const resources = z.strictObject({ records: z.record(name, collection)
  .refine(value => Object.keys(value).length > 0 && Object.keys(value).length <= 8, "Expected 1–8 collections") });
export const fixtures = z.record(name, z.array(z.json()).max(100)).default({});
export type Fixtures = z.infer<typeof fixtures>;
export const record_key = z.string().min(1).max(128).regex(/^[^\u0000-\u001f\u007f]+$/u);
export const binding = z.strictObject({
  installation: z.uuid(), generation: z.uuid(),
  // 本机用户与 Agent 独立，按工作区记录一次明确授权的身份。
  page_grants: z.array(z.strictObject({ workspace_id: z.string().min(1), token: z.uuid() })).optional(),
  grants: z.array(z.strictObject({ agent_id: z.string().min(1), workspace_id: z.string().min(1),
    actions: z.array(z.string()).min(1).max(8) })),
});
export type ProjectBinding = z.infer<typeof binding>;

/** 有存储权限的工程必须逐个动作列出依赖；写入必须能读回对应记录用于确认。 */
export function validate_actions(project: BlockProject, actions: readonly WorkerActionManifest[], service = false) {
  if ((service || actions.some(action => action.signature)) && (project.reads || project.resources || project.instructions)) {
    throw new Error("block_options_denied");
  }
  const allowed = new Set(project.reads?.map(item => `${item.block}.${item.action}`));
  for (const action of actions) {
    const uses = action.uses ?? [];
    const writes = uses.filter(use => !use.startsWith("read:") && use.endsWith(".put"));
    if (new Set(uses).size !== uses.length || (action.access === "write" ? writes.length !== 1 : writes.length !== 0)) {
      throw new Error(`project_invalid_write: ${action.name}`);
    }
    if (project.resources && !action.input) throw new Error(`project_input_required: ${action.name}`);
    for (const use of uses) {
      if (use.startsWith("read:")) {
        if (project.reads && !allowed.has(use.slice(5))) throw new Error(`project_dependency_missing: ${use}`);
        continue;
      }
      const [table, op] = use.split(".");
      if (!/^[a-z][a-z0-9_]*\.(?:get|list|put)$/u.test(use) || !project.resources || !Object.hasOwn(project.resources.records, table!)) {
        throw new Error(`project_unknown_resource: ${use}`);
      }
      if ((op === "put" && !uses.includes(`${table}.get`)) || (op === "list" && writes.length)) {
        throw new Error(`project_invalid_read_set: ${use}`);
      }
    }
  }
}
