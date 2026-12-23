/** Task owner 在异步定义写入、模型准备和执行期间持有的真实占用。 */
export interface TaskAgentOccupancy {
  /** 未知目标时为 undefined，表示目标解析期间可能涉及当前任一 Agent。 */
  agent_ids?: readonly string[];
  /** 占用的业务阶段；报告只包含阶段和稳定资源身份。 */
  state: "mutation" | "writing" | "preparing" | "running" | "scheduling" | "delivering";
  /** 已知时记录 Task 稳定身份，不包含任务正文。 */
  task_id?: string;
}
