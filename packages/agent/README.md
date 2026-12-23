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

Group 与 Agent 都是可联系的主体。默认策略使用 Group 的决策模型判断用户要求、参与范围、待交接事项和实际回复。明确指派无需通过意愿筛选。可选接话时，每个成员使用自己的决策模型，根据本人的 `name`、`role`、`description` 和可见消息判断该角色能否回答、纠错、补充或解决分歧。获选成员使用自己的执行模型、`instruction` 和 AgentSession 回复。自定义 `dispatch_strategy` 自行选择 `member_ids`，异步策略应响应 `abort_signal`。

```ts
/** 按正文顺序传入点名，保留重复出现的成员。 */
const group_session = await group.sessions.create({ workspace });
await group_session.prompt({
  query: `请 @${planner.name} 提案，再由 @${reviewer.name} 评审，最后请 @${planner.name} 修订。`,
  mentions: [planner, reviewer, planner].map(({ id, name }) => ({ agent_id: id, name })),
});
```

`mentions` 中的 `agent_id` 和 `name` 都必须是非空字符串。调度按 ID 区分成员，结合正文判断指派、引用、排除与顺序。识别为有序交接时，按多次有效点名的顺序逐轮执行；自然语言判断可能有误。独立回答可并行，讨论则逐轮读取实际回复。同轮并列表态不算相互回应。

`prompt()` 返回消息接收回执，`subscribe()` 订阅共享消息和运行状态。重试同一 `request_id` 时，去除首尾空白的正文和点名列表（含名称与顺序）须一致。新消息使未执行的判断失效，已开始的发言结束后再处理补充输入。`group.update_definition(options)` 更新群定义，留任成员保留会话，新加入或重新加入的成员从加入后开始读取共享消息。

等待用户补充时保留进度。成员不可用、连续无进展或决策预算耗尽时，自动接力可能中止并记录原因。`group_session.stop()` 中断决策与成员执行，清除待处理标记、进度和在途记录。`group.sessions.list()` 返回摘要；跨进程恢复需要持久化存储，并以原 Workspace 调用 `group.sessions.get(id, { workspace })`。恢复时按 `dispatch_id` 核对已保存的回复，在途结果不明时暂停，不自动重投。先核实实际执行情况，再决定是否重新请求。

## 根目录结构

```text
packages/agent
├── bin/                # 构建输出目录
├── scripts/            # 构建辅助脚本
├── src/                # 源码目录
├── package.json        # 包信息、导出面、脚本
├── README.md           # 包结构说明
└── tsconfig.json       # TypeScript 配置
```

## 当前源码结构

```text
src/
├── index.ts               # 包公开入口
├── agent/                 # Agent facade、状态、模型、环境与执行绑定
├── group/                 # Group 主体、GroupSession 和消息调度策略
├── model/                 # 模型请求与 Tool Loop 内核、消息转换与 prompt 资产
├── host/                  # Agent 宿主端口
├── internal/              # Agent 与 Group 的内部运行时装配
├── plugin/                # Agent 使用的 Plugin 执行协议辅助
├── remote/                # 远程 Agent 与 Session 客户端协议
├── session/               # Session facade、执行编排、消息与持久化
├── tools/                 # Agent 内置 Tool
├── types/                 # agent / executor / session 等包内类型
└── utils/                 # 日志、资源和通用辅助能力
```

## 顶层目录职责

- `src/agent/`
  - SDK facade 层
  - `Agent.ts` 负责本地 Agent 实例装配
  - `AgentSessions.ts` 负责 Session 集合生命周期
  - `ExecutionBinding.ts` 负责 Agent 执行目标绑定

- `src/session/`
  - 目录分两类：执行链（`loop` → `input` → `runner`）与支撑层（`messages`、`storage`）
  - `Session.ts` 是公开 facade 与 Session 对象装配入口（顶层）
  - `loop/` 轮次编排：`SessionLoop`（队列消费与 Turn 生命周期）、`SessionQueue`、
    `SessionTurnContext`、`SessionTurnCompletion`、`SessionTurnFileDiff`，以及驱动它
    所需的跨轮配置状态（`SessionState`、`SessionTitle`、`SessionTitleTask`）
  - `input/` 组装模型输入：`StepInput`（每步输入与冻结 system）、`SessionSystem`、
    `SessionHooks`、`SessionHookPoints`，以及 `composer/`（Composer 实现、组装原语、
    压缩算法与 checkpoint 表读写）
  - `runner/` 发请求与跑工具：`SessionExecutor` 及上限、决策、诊断、错误归一、
    usage 阈值与上下文重试等纯逻辑
  - `messages/` 消息领域：`SessionMessages` 领域入口、Assistant 状态转换与 writer、
    Message codec、Tool effect 投影、文件 Diff、Mutation 广播、用户交互、时间线投影
    （见目录 README）
  - `storage/` 持久化与列表读取：Session SQLite、codec、schema、本地存储、附件，
    以及 `Browse`（列表页轻量状态）与 `SessionMessagePreview`；只使用 AgentStorage，
    不访问项目 Workspace
  - `session.db` 是 canonical Message 唯一事实源
  - Session 由 `AgentSessions` 统一持有；Workspace 只作为 `agent.sessions.create({ workspace })` 或 `agent.sessions.get(session_id, origin_type, { workspace })` 的单次执行输入

- `src/group/`
  - `storage/` 负责 GroupSession 的 metadata、共享消息和调度记录持久化

- `src/model/`
  - 模型协议与 Provider 请求的低层内核，不持有 History Store，也不负责 Message 或 metadata 持久化
  - `ModelStepRunner` / `ModelRequestRunner` 负责单步模型请求与重试；`ModelGenerate` 是共享的一次性生成入口
  - `messages/` 负责 Session Message 与 Model Protocol 之间的转换
  - `prompts/` 放默认 core system prompt 资产及相关生成模块
  - 模型请求与 Tool Loop 的执行编排在 `session/runner/`；模型输入组装在 `session/input/`

- `src/plugin/`
  - 只保留 Agent 公开的 Action schedule 与 Plugin 协议辅助
  - Plugin Registry、Hook 调度与生命周期属于 `@downcity/city`

- `src/remote/transports/` 放 HTTP、RPC transport 及其内部客户端；RPC Server 与 HTTP gateway 由上游宿主管理
- Agent 和 Session 使用宿主传入的 `ModelClient`；City 返回的 `CityModel` 在该协议上额外提供目录与展示元数据。Group 默认策略使用 Group 的决策客户端分批提交布尔问题，并通过成员自己的决策客户端评估可选接话
- 模型由 Agent 定义，Session 在每个 Turn 开始时继承 Agent 当前模型；Turn 内保持一致，修改从下一轮生效，并通过统一的 `ModelClient` 协议调用

- `src/types/`
  - 跨模块、跨包共享协议类型
  - `config/` 放 LLM、execution binding、plugin 配置、start options 等宿主配置契约
  - `runtime/` 放 auth、agent、host、platform 等运行时与控制面共享协议
  - 领域内部类型统一放在 `types/` 下的领域目录，例如 `types/session/`、`types/turn/`；实现目录不再自建 `types/` 子目录

- `src/utils/`
  - 包内通用工具、日志、CLI 输出与存储辅助

## 模块核心与依赖方向

`@downcity/agent` 的核心是一条单 Agent 执行链：

```text
入口协议 -> Agent facade -> SessionLoop -> SessionComposer -> Executor -> SessionMessages
```

其中：

- `agent` 承载本地 Agent 核心运行时
- Workspace、Shell 与 Plugin 实现由 City 持有，Agent 只消费 `@downcity/type` 中的中立协议
- `Agent` facade 是实例级装配中心，持有 instruction、model、tools 与 sessions；env 由 Workspace 持有，Plugin 由 City 持有
- `PluginContext` 由 City 为 Agent/Workspace 执行范围创建，只向 Plugin 投影稳定的受限能力
- `session / executor` 是 Agent 的核心执行分层，Plugin 通过 `SessionHooks` 进入 Session
- `SessionMessages` 是 Message 唯一事实源，Executor 不持有 Store
- `types / utils` 提供横向公共支撑

持久化规则：加入 City 后，AgentSession 使用 `agents/<agent_id>/sessions/<category>/<session_id>/`，
归档后使用 `agents/<agent_id>/archived-sessions/<category>/<session_id>/`；每个 Session 目录包含
`session.db` 与 `attachments/`。物理分区只有 `chat` 与 `work` 两个，角色记录在
`session_state.origin` 里。GroupSession 使用 `groups/<group_id>/sessions/<group_session_id>/`；未加入 City 时两者均使用
当前主体实例的内存 Storage。绑定的 `workspace_id` 分别保存在 AgentSession 的 `session_state` 和
GroupSession 的 `meta.json` 中。GroupSession 的 `rename(title)` 保存标题，`preview_text` 保存最后一条消息摘要。AgentSession 的
状态均由 `session_state` 保存，并始终保留完整且不可变的 `origin`。
