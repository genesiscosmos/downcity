/**
 * city block `workspaces` 动作组。
 *
 * 关键点（中文）
 * - 数据来源是当前 City 已登记的 Workspace 资源，不读本地数据文件。
 * - 只提供列表与详情；创建、改名等写操作不进入 city block。
 * - `get` 与 `list` 共用同一个摘要构造，避免两处口径漂移。
 */

import { create_action } from "@/block/index.js";
import type { BlockContext, BlockWorkspaceHandle } from "@/block/index.js";
import type { CityToolWorkspaceSummary } from "@/city/types/CityBlockData.js";
import { action_result, CityActionError } from "../ActionResult.js";
import { z } from "zod";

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
async function workspaces_list(context: BlockContext): Promise<{ workspaces: CityToolWorkspaceSummary[] }> {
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
async function workspaces_get(context: BlockContext, args: z.infer<typeof get_workspace_input>): Promise<{ workspace: CityToolWorkspaceSummary }> {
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
      execute: ({ context, action_name }) => action_result(action_name, () => workspaces_list(context)),
    }),
    "workspaces.get": create_action({
      description: "Read one workspace by id.",
      returns: "workspace(workspace_id, name, path, is_current)",
      access: "read",
      input_schema: get_workspace_input,
      execute: ({ context, input, action_name }) => action_result(action_name, () => workspaces_get(context, input)),
    }),
  };
}
