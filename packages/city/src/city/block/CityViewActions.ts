/**
 * 消息按钮的执行边界：从正式消息的 Session 重新获取工作区。
 * 点击可发生在模型结束后，单次审批由宿主交互端口承担。
 */
import { randomUUID } from "node:crypto";
import { session_call_context } from "@downcity/type";
import { Workspace } from "@/workspace/Workspace.js";
import { resolve_search_tool_path } from "@/workspace/file/FilePathPolicy.js";
import { create_denied_interaction_port } from "@/block/core/BlockActionInteraction.js";
import type { BlockHostSystem } from "@/block/types/BlockHost.js";
import type { CityBlockRuntimeOptions } from "@/city/types/CityBlockRuntime.js";
import type { CityBlockRuntime } from "./CityBlockRuntime.js";

/** 远程工作区的路径和命令不得解释为本机操作。 */
export function create_view_actions(options: CityBlockRuntimeOptions, runtime: Pick<CityBlockRuntime, "run_action">): NonNullable<BlockHostSystem["view_actions"]> {
  const { runtime_access, host } = options;
  return {
    available(agent_id, workspace_id) {
      const workspace = runtime_access.require_workspace(agent_id, workspace_id);
      return workspace instanceof Workspace && !!workspace.shell;
    },
    async run({ agent_id, session_type, session_id, turn_id, block, action, input }) {
      const agent = runtime_access.get_agent(agent_id);
      if (!agent || (session_type !== "chat" && session_type !== "work")) throw new Error("Invalid button owner");
      const session = await agent.sessions.get(session_id, session_type);
      const workspace = session.get("workspace");
      if (!(workspace instanceof Workspace) || workspace !== runtime_access.require_workspace(agent_id, workspace.id)) throw new Error("Local workspace required");
      if (block === "ui" && action === "show_item_in_folder" && host?.show_item_in_folder && input.path) {
        const file = await resolve_search_tool_path({ root_path: workspace.path, file_path: input.path, mounts: workspace.shell?.describe_sandbox()?.mounts });
        await host.show_item_in_folder(file.file_path);
        return;
      }
      const confirm = host?.confirm_view_shell;
      if (block !== "shell" || action !== "exec" || !workspace.shell || !confirm) throw new Error("Unsupported button action");
      const { cmd, target = "sandbox", reason = "IUI button" } = input;
      if (!cmd || (target !== "sandbox" && target !== "host")) throw new Error("Invalid command");
      const tool_call_id = `button_${randomUUID()}`;
      const interactions = create_denied_interaction_port("ui.button");
      // 沙箱没有 Shell 审批节点；宿主机在 Shell 已解析真实命令和目录后请求确认并记录审计。
      if (target === "sandbox" && !await confirm({ target, cmd, cwd: workspace.path })) throw new Error("Cancelled");
      const result = await runtime.run_action({
        block, action, payload: { cmd, target, ...(target === "host" ? { reason } : {}) },
        site: {
          agent_id, workspace, session_id, ...session_call_context(session), turn_id, tool_call_id,
          interactions: { ...interactions, approval: { async request(request) {
            const payload = request.payload;
            const approved = target === "host" && request.tool_call_id === tool_call_id && request.turn_id === turn_id
              && request.source_type === "shell" && payload.operation === "exec" && payload.command === cmd && typeof payload.cwd === "string"
              && await confirm({ target, cmd, cwd: payload.cwd });
            return { approved, auto_approved: false };
          } } },
        },
      });
      const data = result.data;
      if (!result.success || !data || typeof data !== "object" || Array.isArray(data) || data.exit_code !== 0) throw new Error("Shell action not completed");
    },
  };
}
