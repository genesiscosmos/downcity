/**
 * city block `workspaces` 动作组。
 *
 * 关键点（中文）
 * - 数据来源是当前 City 已登记的 Workspace 资源，不读本地数据文件。
 * - 只提供列表与详情；创建、改名等写操作不进入 city block。
 * - `get` 与 `list` 共用同一个摘要构造，避免两处口径漂移。
 */

import { result_schema, workspace_summary_schema } from "@/city/types/CityBlockData.js";
import { create_action } from "@/block/index.js";
import type { BlockContext, BlockWorkspaceHandle } from "@/block/index.js";
import type { CityToolWorkspaceSummary } from "@/city/types/CityBlockData.js";
import { action_result, CityActionError } from "../ActionResult.js";
import { z } from "zod";

/** 成功回执中的 workspace 字段及其摘要。 */
const workspace_result = z.strictObject({ workspace: workspace_summary_schema });
/** 成功回执中的 workspaces 字段及其摘要。 */
const workspaces_result = z.strictObject({ workspaces: z.array(workspace_summary_schema) });

/** 把 Workspace 投影为模型可读摘要。 */
function describe_workspace(
  context: BlockContext,
  workspace: BlockWorkspaceHandle,
): CityToolWorkspaceSummary {
  return {
    workspace_id: workspace.id,
    name: String(workspace.name || workspace.id),
    path: workspace.path,
    is_current: workspace.id === (context.workspace?.id ?? null),
  };
}

/** 列出当前 City 可见的全部 Workspace。 */
async function workspaces_list(context: BlockContext): Promise<z.infer<typeof workspaces_result>> {
  return {
    workspaces: context.city.workspaces.list().map((workspace) => describe_workspace(context, workspace)),
  };
}

/** `workspaces.get` 的输入。 */
const get_workspace_input = z.strictObject({
  /** Workspace identifier, as returned by workspaces.list. */
  workspace_id: z
    .string()
    .trim()
    .min(1)
    .describe("Workspace identifier, as returned by workspaces.list."),
});

/** 按标识读取单个 Workspace。 */
async function workspaces_get(context: BlockContext, args: z.infer<typeof get_workspace_input>): Promise<z.infer<typeof workspace_result>> {
  const workspace = context.city.workspaces.get(args.workspace_id);
  if (!workspace) {
    throw new CityActionError({
      code: "not_found",
      message: `Workspace not visible in this City: ${args.workspace_id}.`,
      detail: { current_workspace_id: (context.workspace?.id ?? null) },
    });
  }
  return { workspace: describe_workspace(context, workspace) };
}

/** 为当前 Block 实例声明 workspaces 动作，使用完整名称作为目录键。 */
export function workspaces_actions() {
  return {
    "workspaces.list": create_action({
      description: "List every workspace visible in this City.",
      returns: "workspaces(workspace_id, name, path, is_current)",
      access: "read",
      input_schema: z.strictObject({}),
      output_schema: result_schema(workspaces_result),
      execute: ({ context, action_name }) => action_result(action_name, () => workspaces_list(context)),
    }),
    "workspaces.get": create_action({
      description: "Read one workspace by id.",
      returns: "workspace(workspace_id, name, path, is_current)",
      access: "read",
      input_schema: get_workspace_input,
      output_schema: result_schema(workspace_result),
      execute: ({ context, input, action_name }) => action_result(action_name, () => workspaces_get(context, input)),
    }),
  };
}
