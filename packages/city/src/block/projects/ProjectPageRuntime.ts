/** Desktop 本机用户调用通道。与 Work 共用 Worker、数据作用域、读集与条件事务；无 Session、Agent 或宿主依赖端口。 */
import type { project_events } from "./ProjectEvents.js";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { BlockProject } from "./BlockProject.js";
import type { WorkerModuleManifest } from "../WorkerModule.js";
import type { ProjectStore } from "./ProjectStore.js";
import type { WorkerRuntime } from "./WorkerRuntime.js";
import { ProjectRecords } from "./ProjectRecords.js";
import { workspace_scope } from "./ProjectAccess.js";
import { validate_view_result, type ViewContract } from "./ProjectViews.js";

/** 主进程确认实际授权或写入内容。回调由本机宿主提供，不能从 JSON 输入构造。 */
export interface PageHost {
  /** 在每次宿主访问前核对当前工作区。 */
  check(workspace_id: string): void;
  /** 本机对话框直接展示宿主生成的请求。 */
  confirm(operation: "grant" | "revoke" | "write", details: z.infer<ReturnType<typeof z.json>>): Promise<boolean>;
}
const base = z.strictObject({ workspace_id: z.string().min(1), generation: z.uuid() });
export const page_request = z.discriminatedUnion("op", [
  base.extend({ op: z.literal("status") }),
  base.extend({ op: z.literal("grant"), expected: z.uuid() }),
  base.extend({ op: z.literal("revoke"), token: z.uuid() }),
  base.extend({ op: z.literal("run"), token: z.uuid(), action: z.string(), input: z.json(), before: z.json().optional() }),
]);
type Invocation = Extract<z.infer<typeof page_request>, { op: "run" }>;

export function page_runtime(project: BlockProject, version: string, module: WorkerModuleManifest, contract: ViewContract,
  store: ProjectStore, engine: WorkerRuntime, lifetime: () => AbortSignal,
  committed: ReturnType<typeof project_events>["committed"]) {
  const id = project.name;
  const generation = randomUUID();
  const summary = { id, generation, version, title: module.title || id, description: module.description || "", contract };
  return {
    summary,
    async run(args: Invocation, host: PageHost, current: () => void) {
      const { workspace_id, action, input } = args;
      const { binding, storage, fence } = store.data_scope(id);
      const manifest = module.actions.find(item => item.name === action);
      if (!binding || !manifest || !contract.actions.includes(action) || !project.resources ||
        !binding.page_grants?.some(item => item.workspace_id === workspace_id && item.token === args.token)) throw new Error("project_page_grant_required");
      const signal = lifetime();
      const check = async () => {
        if (!isDeepStrictEqual(await storage.get(fence.table, fence.key), fence.expected)) throw new Error("project_catalog_changed");
        signal.throwIfAborted();
        current();
        host.check(workspace_id);
      };
      await check();
      const scope = workspace_scope(binding.installation, workspace_id);
      const records = new ProjectRecords(project.resources, manifest.uses ?? [], {}, { storage, scope, check });
      const result = await engine.action(project, module.body, action, input, async () => { throw new Error("project_page_dependency_denied"); }, signal, manifest, records);
      await check();
      if (!result.success) throw new Error(result.error || "project_page_action_failed");
      const diff = records.seal(manifest.access === "write");
      validate_view_result(contract, action, input, result.data, diff);
      if (!diff) return result.data ?? null;
      if (diff.before !== null && !isDeepStrictEqual(args.before, diff.before)) throw new Error("project_conflict");
      const operation_id = randomUUID();
      const identity = { block: id, version, workspace_id, user_id: "local", action, operation_id };
      if (await host.confirm("write", structuredClone({ ...identity, ...diff })) !== true) throw new Error("project_page_cancelled");
      await check();
      await records.commit(fence, operation_id, { ...identity, collection: diff.collection, key: diff.key, committed_at: Date.now() });
      await committed(workspace_id, action, operation_id, diff.collection, diff.key);
      return { operation_id, record: diff.after };
    },
  };
}
