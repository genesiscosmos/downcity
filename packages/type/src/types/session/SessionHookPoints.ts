/**
 * Session 公开的稳定 Hook 检查点。
 *
 * 关键点（中文）
 * - 检查点由 Session 定义并触发；Power 只选择是否注册处理器。
 * - 该常量是 Agent 与 Power 必须就同一组名字达成一致的协议，因此定义在
 *   共享定义层，不归属任何实现包。
 */

/** Session 运行时的 Hook point 目录。 */
export const SESSION_HOOK_POINTS = Object.freeze({
  /** 使用模型前校验捕获的来源和授权；guard 只能拒绝执行，不能替换模型。 */
  model_execution: "session.model_execution",

  /** 每个 Turn 捕获 system 基线或当前配置预览时允许 Hook 追加命名 blocks。 */
  system_context: "session.system_context",

  /** 每步请求前允许 Hook 追加参考 blocks 或提交必要同源更正；重试复用原输入。 */
  turn_context: "session.turn_context",

  /** 将模型正文中完整的 IUI 围栏校验并转换为单个视图；无处理器时保留普通 Markdown。 */
  iui_view: "session.iui_view",

  /** 模型与工具执行开始或暂停时通知 Hook；不持久化、不重放。 */
  execution_state: "session.execution_state",

  /** canonical Turn 完成提交后通知 Hook 执行副作用。 */
  turn_committed: "session.turn_committed",
} as const);
