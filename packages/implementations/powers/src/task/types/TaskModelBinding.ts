/** Task 后台模型基线与最小宿主模型端口；不携带账户凭据或 City 私有对象。 */
import type { ModelReference } from "@downcity/type";

/** 一次执行捕获的模型来源；运行期间和恢复时保持不变。 */
export interface TaskModelBinding {
  /** 本次执行选定的精确模型引用。 */
  model: ModelReference;
  /** 已确认的非秘密授权来源；后台任务要求可持久恢复的来源。 */
  binding_id: string;
}

/** 定义中的执行范围；结果交付不参与模型选择。 */
export interface TaskModelTarget {
  /** 执行 Agent 的稳定 ID。 */
  agent_id: string;
  /** 执行 Workspace 的稳定 ID。 */
  workspace_id: string;
}

/** 补充普通 Power 句柄未暴露的模型读取和绑定；由可信宿主注入。 */
export interface TaskModelHost {
  /** 解析本次执行的有效模型：显式 Power 配置优先，否则读取执行 Agent。 */
  read(target: TaskModelTarget, configured?: TaskModelBinding): Promise<TaskModelBinding | undefined>;
}
