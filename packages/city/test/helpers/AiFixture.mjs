/** AI 动作的离线环境：真实 City 与 Session，仅替换当前 Town 的模型服务。 */
import { fixture_downtown } from "./FixtureDowntown.mjs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Agent } from "@downcity/agent";
import { City, LocalStorageProvider, Workspace } from "../../bin/index.js";

export const model_ref = id => ({ downtown: "fixture", id });

export async function ai_fixture(kind, options = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), `downcity-${kind}-method-`));
  const workspace_path = path.join(root, "workspace");
  await fs.mkdir(workspace_path);
  const workspace = new Workspace({ id: `${kind}_workspace`, path: workspace_path });
  const agent = new Agent({ id: `${kind}_agent` });
  const city = new City({ downtown: fixture_downtown(), name: "test", storage: new LocalStorageProvider(root), workspaces: [workspace] }).host;
  const approvals = [];
  const entries = options.list_models?.() ?? ["asr", "tts"].map(capability => ({
    id: `${capability}-1`, modalities: [capability],
  }));
  const unexpected = () => { throw new Error("unexpected model call"); };
  Object.assign(city.downtown.models, {
    list: async () => ({
      sources: [{ status: "available", source_id: "fixture" }],
      items: entries.map(entry => ({
        ...entry, model: model_ref(entry.id), binding_id: "test-binding", source_name: "Fixture",
      })),
    }),
    client: () => ({ binding_id: "test-binding" }),
    image_create: options.image_create ?? unexpected,
    image_result: options.image_result ?? unexpected,
    asr: options.asr ?? unexpected,
    tts: options.tts ?? unexpected,
  });
  city.agents.add(agent);
  // block 注册是异步 lifecycle；这里等它稳定后读取 Agent 持有的编译产物。
  await city.blocks.settled();
  // 动作执行时会用调用环境里的 session_id 解析真实 Session 句柄，
  // 因此夹具必须创建真实 Session，并把它的标识回填到调用环境。
  const session = await agent.sessions.create({ workspace });
  const tools = city.block_tools;
  return {
    root,
    workspace_path,
    workspace,
    agent,
    session,
    city,
    tools,
    approvals,
    call: async ({ action, args } = {}) => {
      const result = await tools.ai.execute(
        args === undefined ? { action } : { action, args },
        {
          agent_id: agent.id,
          agent_name: agent.id,
          agent_description: "",
          agent_instructions: [],
          session_id: session.id,
          session_type: session.type,
          session_kind: session.kind,
          workspace,
          turn_id: "turn_test",
          tool_call_id: "call_1",
          messages: [],
          interactions: {
            redact_secret_values: value => value,
            request: async () => { throw new Error("unexpected interaction"); },
            approval: {
              request: async request => {
                approvals.push(request);
                return { approved: true, auto_approved: true };
              },
            },
          },
        },
      );
      return result.output;
    },
    close: async () => {
      await city.close();
      await workspace.dispose();
      await fs.rm(root, { recursive: true, force: true });
    },
  };
}
