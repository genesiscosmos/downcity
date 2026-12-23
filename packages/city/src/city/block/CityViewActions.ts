/**
 * 消息按钮的执行边界：从正式消息的 Session 重新获取工作区。
 * 点击可发生在模型结束后，单次审批由宿主交互端口承担。
 */
import { randomUUID } from "node:crypto";
import { session_call_context } from "@downcity/type";
import { Workspace } from "@/workspace/Workspace.js";
import { create_denied_interaction_port } from "@/block/core/BlockActionInteraction.js";
import { z } from "zod";
import { session_denial } from "@/block/core/BlockCompiler.js";
import type { BlockCallSite } from "@/block/types/BlockCallSite.js";
import type { BlockHostSystem, BlockViewAction } from "@/block/types/BlockHost.js";
import type { CityBlockRuntimeOptions } from "@/city/types/CityBlockRuntime.js";
import type { CityBlockRuntime } from "./CityBlockRuntime.js";

/** 命令审批展示的内容必须和实际执行一致，不允许按钮替换目录、解释器或追加参数。 */
const command = z.strictObject({
  cmd: z.string().min(1).max(512).refine(text => text === text.trim() && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text)),
  target: z.enum(["sandbox", "host"]).default("sandbox"),
  reason: z.string().min(1).max(1024).refine(text => !!text.trim() && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text)).optional(),
});

/** 复用 City 的公开动作目录和执行管线；页面内部注册的操作不属于该目录。 */
export function create_view_actions(
  options: CityBlockRuntimeOptions,
  runtime: Pick<CityBlockRuntime, "get_block" | "run_program_action">,
  availability: (site: BlockCallSite, block: string) => Promise<{ available: boolean }>,
): NonNullable<BlockHostSystem["view_actions"]> {
  const { runtime_access, host } = options;

  function resolve({ block, action, input }: BlockViewAction, site: BlockCallSite) {
    const definition = runtime.get_block(block);
    const actions = definition?.actions;
    if (!definition || !actions || !Object.hasOwn(actions, action) || session_denial(definition, site.session_kind)) return;
    const entry = actions[action];
    if (!entry || (entry.approval && !host?.confirm_view_action)) return;
    if (block === "shell") {
      if (!(site.workspace instanceof Workspace) || !site.workspace.shell) return;
      if (action === "exec" || action === "session_start") {
        if (!host?.confirm_view_shell || !command.safeParse(input).success) return;
      } else if (entry.access !== "read" && !host?.confirm_view_action) return;
    }
    return entry;
  }

  return {
    async available({ agent, session, workspace, turn }, declaration) {
      if (!session || !workspace || (session.type !== "chat" && session.type !== "work")) return false;
      const site = {
        agent_id: agent.id, session_id: session.id, ...session_call_context(session), turn_id: turn?.id,
        workspace: runtime_access.require_workspace(agent.id, workspace.id),
      };
      const entry = resolve(declaration, site);
      if (!entry || entry.input_schema?.zod?.safeParse(structuredClone(declaration.input)).success === false) return false;
      return (await availability(site, declaration.block)).available;
    },
    async run({ agent_id, session_type, session_id, turn_id, block, action, input }) {
      const agent = runtime_access.get_agent(agent_id);
      if (!agent || (session_type !== "chat" && session_type !== "work")) throw new Error("Invalid button owner");
      const session = await agent.sessions.get(session_id, session_type);
      const workspace = session.get("workspace");
      if (!workspace || workspace !== runtime_access.require_workspace(agent_id, workspace.id)) throw new Error("Invalid button workspace");
      const interactions = create_denied_interaction_port("ui.button");
      let site: BlockCallSite = { agent_id, workspace, session_id, ...session_call_context(session), turn_id, interactions };
      const entry = resolve({ block, action, input }, site);
      if (!entry) throw new Error("Button action unavailable");
      const current = () => resolve({ block, action, input }, site) === entry;
      // 普通 Action 在 City 完成参数解析后请求审批。只有本次点击声明的操作可使用该端口。
      site = { ...site, confirm_view_action: async request => request.block === block && request.action === action
        && !!await host?.confirm_view_action?.(request) && current() };
      if (block === "shell" && (action === "exec" || action === "session_start")) {
        const { cmd, target } = command.parse(input);
        const confirm = host?.confirm_view_shell;
        if (!confirm) throw new Error("Shell approval unavailable");
        const operation = action === "exec" ? "exec" : "start";
        const tool_call_id = `button_${randomUUID()}`;
        // 沙箱执行前直接确认；宿主机由 Shell 解析真实目录后发起当次审批。
        if (target === "sandbox" && !await confirm({ target, cmd, cwd: workspace.path })) throw new Error("Cancelled");
        site = { ...site, tool_call_id, interactions: { ...interactions, approval: { async request(request) {
          const payload = request.payload;
          const approved = target === "host" && request.tool_call_id === tool_call_id && request.turn_id === turn_id
            && request.source_type === "shell" && payload.operation === operation && payload.command === cmd && typeof payload.cwd === "string"
            && await confirm({ target, cmd, cwd: payload.cwd }) && current();
          return { approved, auto_approved: false };
        } } } };
      } else if (block === "shell" && entry.access !== "read" && !entry.approval) {
        if (!await host?.confirm_view_action?.({ block, action, input: structuredClone(input) })) throw new Error("Cancelled");
      }
      if (!current()) throw new Error("Button action changed");
      const result = await runtime.run_program_action({ block, action, payload: input, site });
      if (!result.success) throw new Error("Block action not completed");
      const data = result.data;
      if (block === "shell" && action === "exec" && (!data || typeof data !== "object" || Array.isArray(data) || data.exit_code !== 0)) {
        throw new Error("Shell action not completed");
      }
    },
  };
}
