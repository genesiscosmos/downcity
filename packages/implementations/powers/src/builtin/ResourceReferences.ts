/** 内置 Power 的只读所有者装配；各领域自己解释持久化引用，不在删除算法中读取业务表。 */
import path from "node:path";
import { assert_current_data_layout, PowerRepository } from "@downcity/city/local";
import type { AgentResourceOwner } from "@downcity/city";
import { read_task_agent_references, task_storage_path } from "../task/runtime/TaskAgentReferences.js";
import { read_messenger_agent_references, messenger_storage_path, messenger_configuration_agent_ids } from "../messenger/storage/MessengerAgentReferences.js";
import { memory_configuration_agent_ids } from "../memory/storage/MemoryAgentConfiguration.js";
import { read_memory_agent_references } from "../memory/storage/MemoryAgentReferences.js";

/** 持久化只读报告不初始化 Power、调度器、连接器或 Memory Provider。 */
export function create_builtin_agent_reference_owners(root_path: string, immutable = false): AgentResourceOwner[] {
  assert_current_data_layout(root_path);
  return [
    { id: "task", inspect: async (agent_id) => (await read_task_agent_references(task_storage_path(root_path), agent_id)).map(details => finding("task", details)) },
    { id: "messenger", configuration_agent_ids: messenger_configuration_agent_ids, inspect: async (agent_id) => (await read_messenger_agent_references(messenger_storage_path(root_path), new PowerRepository(root_path).get_config("messenger"), agent_id, immutable)).map(details => finding("messenger", details)) },
    { id: "memory", configuration_agent_ids: memory_configuration_agent_ids, inspect: async (agent_id) => [
      ...(memory_configuration_agent_ids(new PowerRepository(root_path).get_config("memory")).includes(agent_id) ? [finding("memory", { kind: "memory_execution_agent", agent_id })] : []),
      ...(await read_memory_agent_references(path.join(root_path, "powers", "memory", "data", "shared"), agent_id)).map(details => finding("memory", details)),
    ] },
  ];
}

/** 既有配置/详情浏览复用所有者报告，返回公开地址而非私有配置。 */
export async function read_power_agent_references(root_path: string, agent_id: string, immutable = false): Promise<Record<string, unknown>[]> {
  const result: Record<string, unknown>[] = [];
  for (const owner of create_builtin_agent_reference_owners(root_path, immutable)) for (const report of await owner.inspect(agent_id)) result.push({ ...report.details });
  return result;
}

/** 统一包装事实，不复制业务引用判断。 */
function finding(owner: string, details: Record<string, unknown>) {
  return { owner, status: "blocked" as const, kind: String(details.kind), details };
}

/** 与离线删除报告相同的 owner 解析配置关联，控制面只校验返回的正式 Agent ID。 */
export function read_power_configuration_agent_ids(root_path: string, power_id: string, config: Record<string, unknown>): readonly string[] {
  return create_builtin_agent_reference_owners(root_path).find(owner => owner.id === power_id)?.configuration_agent_ids?.(config) ?? [];
}
