/** 工作区绑定与变更确认。只信任 City 的安装、调用身份与已校验记录，不执行项目提供的审批代码。 */
import type { project_events } from "./ProjectEvents.js";
import { isDeepStrictEqual } from "node:util";
import { randomUUID, createHash } from "node:crypto";
import type { BlockContext } from "../index.js";
import type { WorkerActionManifest } from "../WorkerModule.js";
import { request_block_action_approval } from "../core/BlockActionApproval.js";
import type { ProjectBinding } from "./ProjectResources.js";
import type { ProjectStore } from "./ProjectStore.js";
import { ProjectRecords } from "./ProjectRecords.js";
import type { BlockProject } from "./BlockProject.js";

/** 升级保留数据，但不将旧版授权隐式转移给新源码。 */
export function next_binding(previous: ProjectBinding | undefined, resume: boolean): ProjectBinding {
  return { installation: previous?.installation ?? randomUUID(), generation: randomUUID(),
    ...(resume && previous?.page_grants ? { page_grants: previous.page_grants } : {}),
    grants: resume && previous ? previous.grants : [] };
}

export function workspace_scope(installation: string, workspace_id: string) {
  return `project:${JSON.stringify([installation, workspace_id])}`;
}

/** 绑定一轮操作的身份、数据范围与审批前的版本条件。每个写动作只能提交一份计划。 */
export function begin_access(store: ProjectStore, project: BlockProject, version: string, manifest: WorkerActionManifest,
  context: BlockContext, abort_signal: AbortSignal, check_caller: () => Promise<void>) {
  const workspace_id = context.workspace?.id;
  const agent_id = context.agent.id;
  const session_id = context.session?.id;
  const turn_id = context.turn?.id;
  const { tool_call_id, interactions } = context.call;
  const { storage, fence, binding } = store.data_scope(project.name);
  if (!binding || !workspace_id || !session_id || !turn_id || !project.resources ||
    !binding.grants.some(grant => grant.agent_id === agent_id && grant.workspace_id === workspace_id && grant.actions.includes(manifest.name))) {
    throw new Error("project_grant_required");
  }
  const write = manifest.access === "write";
  if (write && (!tool_call_id || !interactions.approval)) throw new Error("project_interactive_write_required");
  const scope = workspace_scope(binding.installation, workspace_id);
  const check = async () => {
    if (!isDeepStrictEqual(await storage.get(fence.table, fence.key), fence.expected)) throw new Error("project_catalog_changed");
    await check_caller();
    abort_signal.throwIfAborted();
  };
  const records = new ProjectRecords(project.resources, manifest.uses ?? [], {}, { storage, scope, check });
  const operation_id = createHash("sha256").update(JSON.stringify([scope, agent_id, session_id, turn_id, tool_call_id, manifest.name])).digest("hex");
  const identity = { operation_id, block: project.name, action: manifest.name, version, workspace_id, agent_id };
  return {
    records,
    check,
    async existing() {
      return write ? storage.get(`${scope}:$receipts`, operation_id) : undefined;
    },
    async finish(committed: ReturnType<typeof project_events>["committed"]) {
      const diff = records.seal(write);
      await check();
      if (!diff) return;
      const denial = await request_block_action_approval({
        block_name: project.name, action_name: manifest.name, require_user: true,
        description: `Confirm record change: ${workspace_id} · ${diff.collection} · ${diff.key}`,
        payload: { ...identity, ...structuredClone(diff) },
        site: { agent_id, session_id, turn_id, tool_call_id, interactions, abort_signal },
      });
      if (denial) throw new Error(denial.error ?? "project_not_approved");
      await check();
      await records.commit(fence, operation_id, { ...identity, collection: diff.collection, key: diff.key, committed_at: Date.now() });
      await committed(workspace_id, manifest.name, operation_id, diff.collection, diff.key);
      return operation_id;
    },
  };
}
