/** Memory 配置强引用投影：在线配置提交与离线内建 owner 使用同一个同步解释器。 */
export function memory_configuration_agent_ids(config: Record<string, unknown>): readonly string[] {
  const agent_id = config.execution_agent_id;
  if (agent_id === undefined || agent_id === "") return [];
  if (typeof agent_id !== "string" || !/^[a-z0-9_]+$/u.test(agent_id)) throw new Error("Invalid Memory execution_agent_id");
  return [agent_id];
}
