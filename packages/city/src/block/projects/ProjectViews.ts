/** 声明式单集合页面。只读取 AST 字面量，核对动作契约，不在宿主执行工程代码。 */
import ts from "typescript";
import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import type { WorkerModuleManifest } from "../WorkerModule.js";
import type { ProjectRecords } from "./ProjectRecords.js";
import type { BlockProject } from "./BlockProject.js";
import { object_schema, record_key } from "./ProjectResources.js";

const id = z.string().regex(/^(?!constructor$|prototype$|then$)[a-z][a-z0-9_]{0,47}$/u);
const names = z.array(id).min(1).max(32).refine(items => new Set(items).size === items.length);
const form = z.strictObject({ action: id, fields: names });
const declaration = z.strictObject({
  main: z.strictObject({ kind: z.literal("collection"), query: id, key: id, columns: names,
    open: z.literal("item"), create: z.literal("new_item"), filter: id.optional() }),
  item: z.strictObject({ kind: z.literal("resource"), query: id, key: id, forms: z.array(form).max(6) }),
  new_item: form.extend({ kind: z.literal("form") }),
});
export type ProjectViews = z.infer<typeof declaration>;

/** 只接受有限深度的字符串、数组和对象。拒绝展开、方法、计算属性和重复字段。 */
export function literal(node: ts.Expression, depth = 0): unknown {
  if (depth > 6) throw new Error("project_view_depth");
  if (ts.isStringLiteral(node)) return node.text;
  if (ts.isArrayLiteralExpression(node)) return node.elements.map(child => literal(child, depth + 1));
  if (!ts.isObjectLiteralExpression(node)) throw new Error("project_static_view_required");
  const result: Record<string, unknown> = Object.create(null);
  for (const child of node.properties) {
    if (!ts.isPropertyAssignment(child) || !(ts.isIdentifier(child.name) || ts.isStringLiteral(child.name))) throw new Error("project_static_view_required");
    const name = id.parse(child.name.text);
    if (Object.hasOwn(result, name)) throw new Error("project_view_duplicate");
    result[name] = literal(child.initializer, depth + 1);
  }
  return result;
}

export function parse_views(node: ts.Expression): ProjectViews {
  return declaration.parse(literal(node));
}

/** 页面只能使用本集合记录，不具备 Work 的宿主读取端口。表单完整覆盖输入，详情的主键由标签传入。 */
export function view_contract(project: BlockProject, module: WorkerModuleManifest) {
  const views = module.views;
  if (!views) return;
  const { main, item, new_item } = views;
  const table = module.actions.find(action => action.name === main.query)?.uses?.[0]?.split(".")[0];
  const spec = table && project.resources?.records[table];
  if (!table || !spec || main.key !== spec.key || item.key !== spec.key || !main.columns.includes(spec.key)
    || main.columns.some(key => !Object.hasOwn(spec.fields, key))) throw new Error("project_view_collection_invalid");
  const fields = spec.fields;
  const actions: string[] = [];
  function require_action(name: string, op: "list" | "get" | "put", keys: string[]) {
    const action = module.actions.find(value => value.name === name);
    const uses = op === "put" ? [`${table}.get`, `${table}.put`] : [`${table}.${op}`];
    if (!action?.input || action.http || actions.includes(name) || action.access !== (op === "put" ? "write" : "read")
      || !isDeepStrictEqual([...(action.uses ?? [])].sort(), uses) || !isDeepStrictEqual(Object.keys(action.input).sort(), [...keys].sort())
      || (op === "list" && (action.input.after !== "string" || action.output))
      || (op !== "list" && (action.input[main.key] !== "string" || (action.output && !isDeepStrictEqual(action.output, fields))))) {
      throw new Error(`project_view_action_invalid: ${name}`);
    }
    actions.push(name);
    return action.input;
  }
  require_action(main.query, "list", ["after"]);
  if (main.filter) require_action(main.filter, "list", ["after"]);
  require_action(item.query, "get", [item.key]);
  const forms = [...item.forms, new_item].map(value => ({ ...value,
    input: require_action(value.action, "put", value === new_item ? value.fields : [item.key, ...value.fields]) }));
  return { views, table, fields, forms, actions };
}
export type ViewContract = NonNullable<ReturnType<typeof view_contract>>;

/** 列表和单行返回值必须符合显示契约，主键唯一，单行查询不能切换目标。 */
export function validate_view_result(contract: ViewContract, action: string, input: unknown, data: unknown,
  diff: ReturnType<ProjectRecords["seal"]>) {
  const { views, fields } = contract;
  const key = views.main.key;
  const row = object_schema(fields).refine(value => record_key.safeParse(value[key]).success);
  // 预览样例和真实表单使用相同的目标与建档/编辑检查，不能把编辑表单绑定到创建操作。
  if (contract.forms.some(form => form.action === action)) {
    if (!diff || diff.collection !== contract.table || diff.key !== (input as Record<string, unknown>)[key]
      || (action === views.new_item.action) !== (diff.before === null)) throw new Error("project_conflict: invalid form target");
    return;
  }
  if (action === views.main.query || action === views.main.filter) {
    const page = z.strictObject({ items: z.array(row).max(50), next: record_key.nullable() }).parse(data);
    if (new Set(page.items.map(value => value[key])).size !== page.items.length) throw new Error("project_view_duplicate_key");
  } else if (action === views.item.query && data !== null) {
    if (row.parse(data)[key] !== (input as Record<string, unknown>)[key]) throw new Error("project_view_key_mismatch");
  }
}
