/** Task 后台模型基线与最小宿主模型端口；不携带账户凭据或 City 私有对象。 */
import type { ModelReference } from "@downcity/type";
import type { TaskDeliverySession } from "./Task.js";

/** 一次执行捕获的模型来源；运行期间和恢复时保持不变。 */
export interface TaskModelBinding {
  /** 本次执行选定的精确模型引用。 */
  model: ModelReference;
  /** 已确认的非秘密授权来源；后台任务要求可持久恢复的来源。 */
  binding_id: string;
}

/** 由定义决定的模型读取范围；交付 Session 只在同 Agent/Workspace 时提供。 */
export interface TaskModelTarget {
  /** 执行 Agent 的稳定 ID。 */
  agent_id: string;
  /** 执行 Workspace 的稳定 ID。 */
  workspace_id: string;
  /** 交付身份的范围校验；模型始终读取执行 Agent 定义。 */
  delivery_session?: TaskDeliverySession;
}

/** 补充普通 Power 句柄未暴露的模型读取和绑定；由可信宿主注入。 */
export interface TaskModelHost {
  /** 解析本次执行的有效模型：显式 Power 配置优先，否则读取执行 Agent。 */
  read(target: TaskModelTarget, configured?: TaskModelBinding): Promise<TaskModelBinding | undefined>;
}
