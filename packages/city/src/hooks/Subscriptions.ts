/**
 * Agent 订阅集合。编译结果只用于绑定事件，代码与投递进度共用原子存储和版本检查。
 * 不启动第二套观察器；不同 Agent 即使使用相同源码，也只读写自己的安装实例。
 */
import type { AgentHooks, AgentHookView, AgentSubscription, AgentSubscriptions } from "@downcity/agent";
import { subscription_module } from "./SubscriptionModule.js";

function snapshot(view: AgentHookView): AgentSubscription {
  if (typeof view.action === "string" || !("subscription" in view.action)) throw new Error("subscription_not_found");
  const source = view.action.subscription;
  const { description } = subscription_module(source);
  const { id: name, version, workspace_id, state, runs, paused = false } = view;
  return { name, description, source, version, workspace_id, state, runs, paused };
}

export function subscriptions(hooks: AgentHooks): AgentSubscriptions {
  async function list(workspace_id?: string) {
    return (await hooks.list()).filter(row => (!workspace_id || workspace_id === row.workspace_id)
      && typeof row.action === "object" && "subscription" in row.action).map(snapshot);
  }
  async function get(name: string) { return (await list()).find(row => row.name === name); }
  async function current(name: string, expected: string) {
    const row = await get(name);
    if (!row || row.version !== expected) throw new Error("subscription_version_conflict");
    return row;
  }
  async function save(source: string, workspace_id: string, paused: boolean, previous?: AgentSubscription) {
    const { name: id, on } = subscription_module(source);
    if (previous && id !== previous.name) throw new Error("subscription_name_immutable");
    return snapshot(await hooks.save({ id, workspace_id, on, paused, action: { subscription: source } }, previous?.version));
  }
  async function toggle(name: string, expected: string, paused: boolean) {
    const row = await current(name, expected);
    return row.paused === paused ? row : save(row.source, row.workspace_id, paused, row);
  }
  return Object.freeze<AgentSubscriptions>({
    list, get,
    add: (source, workspace_id) => save(source, workspace_id, false),
    async update(name, source, expected) {
      const row = await current(name, expected);
      return save(source, row.workspace_id, row.paused, row);
    },
    pause: (name, expected) => toggle(name, expected, true),
    resume: (name, expected) => toggle(name, expected, false),
    async remove(name, expected) {
      await current(name, expected);
      await hooks.remove(name, expected);
    },
  });
}
