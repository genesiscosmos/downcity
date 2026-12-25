# @downcity/agent

`@downcity/agent` 是 Downcity 的单 Agent runtime 包。`Agent` 持有身份、模型、指令、Tool 与 Session，并可独立于 City 运行。

它负责把单个 Agent 装配成可执行运行时，包括：

- 本地 SDK：`Agent`、`Group`、`Session`
- 内部执行内核：Session Composer、LLM/Tool Loop、增量输出
- 中立宿主执行端口：接收 City 提供的 Tool、SessionHooks 与 Workspace 协议

CLI 与 Desktop 通过 `@downcity/city` 读取宿主配置并显式装配 `Agent`，再将 City 级 Plugin 注册到 `City`。调用 `city.agents.add(agent)` 后，City 中全部 Plugin 自动对该 Agent 可用；Agent 不保存 Plugin 实例。Plugin 的实例、配置投影、Hook scope 与生命周期均由 City 持有。

## 包定位

- 面向单个 Agent 项目的执行面
- 对外通过 `@downcity/agent` 根入口暴露公共 API
- 负责 Session SDK、Executor 内核、中性执行端口与 SDK 本地 Agent
- 不负责多 Agent registry、control plane daemon、console UI 聚合和平台级编排

## 与其他包的边界

- `@downcity/agent`
  - Agent、Group、Session
  - Session SDK、Executor 内核和中性执行端口
- `@downcity/city`
  - City 组合根、Workspace/Downtown 装配、RemoteAgent 与 HTTP/RPC transport
  - Plugin Registry、Hook 调度、唯一实例和生命周期
  - `@downcity/city/local` 提供本地数据库、配置 Repository 与 Plugin Loader
- `@downcity/city/plugin`
  - Plugin 作者协议、Context、Action、Hook、Lifecycle 与统一 City module
- `downcity`
  - CLI City daemon 与平台控制面
- `@downcity/ui`
  - React UI 组件与展示层

Session ID 由 `agent.sessions.create()` 内部生成；创建接口不接受调用方指定的
`session_id`。Session 来源分两层：`category` 只有 `chat` 与 `work` 两个值，同时承担
存储分区与身份作用域；`type` 是具体角色。已知角色有 `agent`（Agent 主会话）、
`channel`（外部聊天）、`group`（群聊）、`chrome`（浏览器扩展）、`work`（普通工作会话）、
`task`（任务会话），它们各自归入哪个分类由 SDK 决定。创建接口默认来源是
`{ category: "work", type: "work" }`；其他创建方可以在 `create({ origin })` 中声明自定义
`origin.type`，此时必须显式给出 `category`，否则立即失败——分类不可推断的取值不允许静默落到默认分区。

恢复已有 Session 使用 `agent.sessions.get(session_id, category = "work")`；该调用只读取指定分类
的分区，不跨目录猜测。分类不足以区分同一分类下的角色（主会话与外部聊天同属 `chat`），
需要按角色过滤时用 `agent.sessions.list({ category, origin_type })`。如果 Session 创建时绑定了
Workspace，恢复时可以通过第三个参数传入同一个 Workspace，例如
`get(session_id, "work", { workspace })`。

### Group 与 GroupSession

Group 是公开交流空间，不持有群级模型、决策模型或调度策略。成员关系本身就是内建订阅：用户或成员公开消息到达后，每个成员独立读取自己可见的公开上下文，并使用自己的 `decision_model` 判断是否参与。明确 `@` 某个成员时，该成员直接参与；没有新贡献时可以保持沉默，所有成员都可以不回复。获得参与资格的成员使用自己的执行模型和私有 AgentSession 生成公开回复，回复会再次成为公开事件并触发其他成员的独立判断。

```ts
const group_session = await group.sessions.create({ workspace });
await group_session.prompt({
  query: `请 @${planner.name} 提案，再请 @${reviewer.name} 评审。`,
  mentions: [planner, reviewer].map(({ id, name }) => ({ agent_id: id, name })),
});
```

GroupSession 只负责公开消息、成员可见范围、私有 Session 复用、附件权限、事件投递、并发上限和停止。成员没有群聊专属方法；订阅执行入口由 SDK 提供，City 的 Hook 和脚本 Subscription 复用同一执行协议。新消息会取消尚未开始的旧判断，已经开始的成员执行会完成后再处理补充输入。停止会中断判断和成员执行，并清空未消费消息。跨进程恢复只核对已经持久化的投递结果，不自动重做不确定的外部执行。
