# Downcity 工程设计与代码演进规范

> 状态：必须遵循
>
> 适用范围：Downcity 全仓库，包括 SDK、CLI、Server、Plugin、Shell、Sandbox、Service、UI 与文档
>
> 目标：把产品意图稳定地转化为边界清晰、复杂度可控、可以长期演进的代码
>
> 更新时间：2026-07-26

## 1. 这份规范解决什么问题

代码质量不只取决于某个函数是否正确，更取决于概念是否必要、职责是否放对位置、依赖方向是否稳定，以及系统变化时是否仍然容易理解。

Downcity 的工程目标不是追求最多的抽象、最强的限制或最通用的框架，而是：

> 用最少且语义准确的概念，建立明确的资源所有权、能力边界和生命周期，让系统在开放、稳定、安全与跨平台之间保持可解释的平衡。

本规范用于指导以下决策：

- 新能力应该属于哪个 package、对象和领域。
- 是否应该新增抽象、接口、上下文或中间层。
- Agent、Workspace、Session、Plugin、Shell 和宿主如何协作。
- 哪些逻辑应该跨平台，哪些差异必须下沉到平台 Adapter。
- 公开 API、类型、存储协议和文档如何演进。
- 遇到 Bug 时应该局部修补，还是重新整理错误的职责边界。
- 大型修改如何设计、迁移、验证和提交。

## 2. 设计决策的优先顺序

设计代码时，按照下面的顺序思考：

```text
产品意图
  → 领域职责
  → 所有权与生命周期
  → 依赖方向
  → 最小公开 API
  → 数据与失败语义
  → 具体实现
```

不能从“现有文件放在哪里”或“怎样少改几行”开始倒推架构。现有结构只能作为事实输入，不能自动成为未来设计的理由。

### 2.1 先问意图

每个能力都必须先用一句话说明它解决的真实问题。例如：

- Workspace 回答“这个 Agent 可以使用哪些项目资源”。
- Agent 回答“一个主体如何组织身份、模型、指令、工具和 Session”。
- City 回答“多个主体、Workspace、Plugin 与宿主资源如何被统一持有和释放”。
- Session 回答“连续对话如何排队、执行、持久化和恢复”。
- Shell 回答“命令和进程如何执行”。
- Sandbox Adapter 回答“如何在当前操作系统落实进程隔离”。

如果一个对象无法用一句稳定的话描述，它通常是职责混合、命名错误或尚无必要。

### 2.2 再确定所有权

所有状态和资源都必须有唯一、明确的拥有者。拥有者负责：

- 创建。
- 对外暴露必要能力。
- 维护状态不变量。
- 处理失败与恢复。
- 在生命周期结束时释放。

被多个对象使用不等于被多个对象拥有。共享使用必须通过稳定引用、只读视图或明确接口完成，不能复制出多个事实源。

### 2.3 最后才选择实现

类、接口、事件、数据库、JSONL、HTTP、RPC 和 Adapter 都只是实现手段。不要因为某种模式常见，就先创建模式再寻找用途。

## 3. 核心工程哲学

### 3.1 意图优先于目录

代码归属由业务意图决定，不由历史位置、导入便利性或当前调用者决定。

判断一个能力属于哪个模块时，使用以下问题：

1. 它维护的状态是谁的状态？
2. 它失败时应该由谁处理？
3. 它的生命周期跟随谁？
4. 如果更换调用方，它的职责是否仍然成立？
5. 它是否迫使下层理解上层业务？

例如，多 Agent 管理、daemon、全局配置和平台账号属于 CLI/City 控制面，不属于单 Agent SDK。即使 Agent 包过去已经实现这些能力，也应该迁回真正的拥有者。

### 3.2 最少概念原则

新增一个公共概念的成本远高于新增一个私有函数。每个新概念都会带来：

- 新的心智负担。
- 新的依赖路径。
- 新的生命周期问题。
- 新的扩展与兼容预期。
- 新的文档和测试责任。

只有同时满足以下条件时，才考虑新增公共抽象：

- 它表达独立且长期稳定的业务意图。
- 它拥有真实状态、资源或策略。
- 它能消除重复规则，而不是只转发调用。
- 删除它会让多个模块重新产生同一种复杂度。

没有独立语义的 `Host`、`SystemHandler`、`Manager` 或 Service Container 不应存在。单纯把多个服务装进一个对象，不构成合理抽象。

### 3.3 组合优于万能抽象

优先组合职责明确的对象：

```text
Workspace = ResourceId + Capabilities + Env + Shell?

Agent = Identity + Model + Instruction + Tools + Sessions

City = Agents + Workspaces + Plugins + Storage + Transports

SessionContext = Workspace resources + tools + env + Plugin execution view

Session = State + Queue + Messages + Composer + Executor + Approvals

Shell = Sandbox Provider + Workspace Sandbox + Command/Process Protocol + Shell Sessions
```

不要创建一个可以访问所有资源、转发所有方法的万能对象。万能对象会隐藏依赖，使测试、替换、权限分析和生命周期管理变得困难。

### 3.4 高内聚、低耦合不是接口数量

解耦的目标是让变化被限制在正确的边界内，不是让每两个类之间都增加一层接口。

好的解耦表现为：

- 模块只知道完成职责所需的最少信息。
- 上层组合下层，下层不反向理解上层业务。
- 平台变化不会进入 Agent 和 Session。
- 存储实现变化不会进入 Executor。
- Plugin 变化不会修改 Workspace 的职责。

如果一个接口只被一个实现使用、没有形成清晰边界，也没有测试替换价值，可以直接依赖具体实现。

### 3.5 单一事实源

同一状态只能有一个权威来源。

典型规则：

- SessionMessages 是会话消息的 canonical source。
- Workspace 持有 Workspace env，Agent 不复制另一份 env。
- City Plugin Runtime 持有已注册 Plugin、生命周期与 execution lease，Agent 不复制 Plugin 状态。
- SessionStore 基于 City 提供的 AgentStorage 私有 FileSystem 实现持久化，不写入项目目录。
- 运行中状态通过事件或 getter 投影，不能在 Context 中复制后长期漂移。

缓存可以存在，但必须明确：

- 缓存从哪个事实源生成。
- 何时失效。
- 是否可以重建。
- 崩溃后是否影响正确性。

### 3.6 生命周期必须闭合

创建资源的对象必须负责关闭资源，除非 API 明确转移所有权。

需要明确管理的资源包括：

- 子进程和 PTY。
- Sandbox。
- 文件锁和数据库连接。
- Timer、Schedule 和后台 Worker。
- 网络 Server、Socket 和订阅。
- Plugin lifecycle。
- 日志缓冲区。

每个长期对象都应回答：谁创建我、谁等待我 ready、谁 dispose 我、dispose 失败时如何收口。

### 3.7 状态变化发生在检查点

运行中的系统不能让配置在任意代码行隐式漂移。

模型、Plugin、env、instruction、compact 和审批状态等变化，应在明确的边界提交，例如：

- Session Turn 开始。
- Model Step 结束。
- Queue command 被消费。
- Plugin execution lease 释放。
- 持久化事务提交。

这样可以保证一次执行看到的上下文一致，也可以解释变化何时生效。

## 4. Downcity 的领域边界

### 4.1 Workspace 是工作资源

Workspace 统一持有一个 Agent 可以使用的项目资源：

- 规范化后的项目根目录。
- Rooted FileSystem。
- 文件与搜索工具。
- Workspace env。
- 可选的独立持久 Sandbox。
- 可选 Shell。

Workspace 不负责：

- 模型调用。
- Session 编排。
- Plugin 业务。
- daemon 和多 Agent 管理。
- 用户级全局配置。
- Agent、Session、Plugin 的运行存储。

Workspace 可以登记在 City 内，也可以由宿主在 City 外管理。它可以代表本地目录、SSH
远程目录、容器、云电脑或其他工作环境；文件系统不是 Workspace 的必要条件。

Workspace 必须有稳定 ID。存在 Shell 时，Workspace 持有 Shell；Shell 在绑定 Workspace 时创建并持有一个独立、持久且可恢复的 Sandbox，并把项目显式挂载到隔离环境固定路径 `/workspace`。同一 Workspace 的多个 Chat Session 共享该 Shell 的 Sandbox HOME、工具链、缓存与安装结果；不同 Workspace 不共享可写 Sandbox 状态。普通 Shell dispose 只停止计算资源并保留文件系统，只有显式 reset 才删除持久状态。

Agent 定义不保存 Workspace 绑定；宿主在一次具体执行开始时创建 Workspace，并通过 `agent.sessions.create({ workspace })` 创建 Session。一个 Agent 可以同时使用多个 Workspace；Workspace 只提供当前 Session 的项目文件、Sandbox、Shell、env 与工具，Session 仍由 AgentSessions 统一持有。项目目录只承担真实项目文件与命令 cwd，不承担 Downcity 运行状态。Workspace 上下文只作为 Session 的内部执行参数，不构成新的领域所有者。

### 4.2 Agent 是单 Agent 组合根

Agent 持有：

- 稳定身份。
- 模型和 instruction。
- Agent 级自定义工具。
- Agent 自身长期运行状态。

Agent 不持有单一 Workspace。AgentSessions 是 Agent 唯一的 Session 集合；Workspace 通过 `agent.sessions.create({ workspace })` 或 `agent.sessions.get(session_id, origin_type, { workspace })` 注入单个 Session。Agent 独立运行时不依赖 City；加入 City 后直接持有 `CityRuntime` 最小协议引用，不增加 Attachment、Host 或 WorkspaceEntry 等中间领域对象。`CityRuntime` 只表达 Agent 真正需要的 Storage、Workspace 查询、Session Tool/Hook 和生命周期能力，具体 `City` 负责实现，Agent 不依赖 `@downcity/city` package。

加入 City 后，每个 Agent 的运行状态统一保存在：

```text
~/.downcity/agents/<agent_id>/
```

该目录包含 Agent 的 Session、日志及 Desktop 主会话专属 `main/` 目录。主会话使用固定私有 Workspace，不绑定项目；`session_start` 必须明确指定项目 `workspace_id`，宿主通过 `AgentOptions.resolve_work_workspace` 校验和注入项目实例，不继承主会话目录。专属 Workspace 仅由 City 运行时持有，不登记到用户项目 Repository。Session 按来源存放在 `<agent_root>/sessions/<origin_type>/<session_id>/`，归档后进入 `<agent_root>/archived-sessions/<origin_type>/<session_id>/`；来源类型是任意非空字符串，默认值为 `chat`，路径层会对它做安全、可逆的单目录段编码。每个 Session 目录包含 `session.db` 与 `attachments/`，只有创建或恢复时传入 Workspace，Session 的 `session_state` 才记录 `workspace_id`。执行期 `PluginContext.storage.path/files` 指向当前 Agent/Plugin 的私有目录 `~/.downcity/agents/<agent_id>/plugins/<plugin_id>/`，Workspace 路径始终只指向真实项目。Plugin 的唯一宿主配置不进入运行时目录，保存在 `~/.downcity/plugins/<plugin_id>/config.toml`；Plugin 唯一实例的 lifecycle storage 由 City 另行分配。

Agent 不负责：

- 自动选择平台 Sandbox。
- 管理全局 Agent registry。
- 管理 daemon、HTTP/RPC Server 生命周期。
- 持有 City 控制面配置。
- 持有 Plugin 实例、Registry 或 Plugin 生命周期。
- 暴露 Plugin 专用内部上下文给宿主。

宿主依赖 Agent facade；PluginContext 只用于向 Plugin 投影最小且稳定的执行能力。

### 4.3 Session 是连续执行边界

Session 负责：

- 输入排队。
- Turn 与 Step 编排。
- 消息和 Metadata 持久化。
- Turn system 内存基线与请求前必要更正。
- 审批、停止、压缩和恢复。
- 对外发布 Mutation。

Session 不负责平台差异，也不直接拼接物理存储路径。

### 4.4 Group 是集体主体

Group 与 Agent 并列为可联系的主体。Group 持有身份、模型、成员关系和消息调度策略；
City 持有实际 Workspace 与 Storage，具体 GroupSession 在创建时引用 Workspace。Group 不拥有 Agent，
但拥有 `GroupSessions` 集合；每个 GroupSession 是一次独立的群聊上下文，统一拥有共享消息、
传播过程、成员运行态，以及调度 Turn 的排队、模型取消和状态持久化。调度只是 GroupSession
根据当前对话、Group 目标和成员语义画像决定有限阶段计划的内部运行机制，不能形成独立 Session，也不能提升到
Group 或挂到任一成员 Agent 下。成员执行仍通过成员 Agent 的 `AgentSessions` 完成，并在 Session
metadata 中记录 Group 与 GroupSession 来源。Group 的注意力策略只决定当前消息投递给哪些
成员及其具体任务，不定义 leader 或其他固定角色。调度策略只接收 Agent 的 `id/name/description`，
不能访问完整 Agent、instruction、Plugin 或工具。阶段之间串行执行，同一阶段的成员任务并行执行；
只有后续成员选择必须依赖当前真实结果时才继续自动调度，用户意图已经满足时必须语义停止。
自动调度次数上限与重复路径检测只作为异常熔断，不能作为正常完成机制。GroupSession 的消息与 metadata 通过
City Storage 的 `groups/<group_id>/sessions/<group_session_id>/` 作用域持久化；没有 City
时使用该 Group 自己的内存 Storage。
调度 Turn 日志位于同一 GroupSession 作用域的 `dispatch/` 子目录，Group
共享消息正文仍是唯一事实源，调度日志只保存消息引用、决策和生命周期状态。Group 的调度策略
决定当前消息由哪些成员完成什么任务、如何分阶段，以及是否需要依据结果继续判断；默认策略使用
Group.model 进行 AI 调度，没有模型或模型调用失败时记录明确失败，不允许静默回退另一套规则。
Workspace 是 GroupSession 的执行资源，随后由成员 AgentSession 使用；Shell 仍属于 Workspace 的能力边界。

### 4.5 Plugin 是唯一扩展产品单元

Plugin 可以独立提供两类可选能力：

- `main`：统一导出 City Plugin 实例、生命周期与宿主管理 actions。
- `renderer`：按宿主协议声明的 React ESM 入口，成对导出 `sidebar` / `mainview` 业务插槽；`config`、`agent_config`、资源 `views`、`activity`、`input` 和消息 `view` 独立声明。

这些能力属于同一个 Plugin ID。工作页面成对声明 `sidebar` 与 `mainview`，两者接收 `{ power, navigation, notifications, ui }`，共享业务网关、路由和刷新版本。注册能力为 `has_sidebar` / `has_mainview`，业务 action surface 为 `mainview`。Sidebar 使用宿主 `Sidebar` 布局展示资源和筛选，主内容使用 `Page`；集合复用 `List`、`ListSection`、`ListItem`、`TreeItem`、`ListHint` 与 `CreateMenu`。`config`、`agent_config`、资源 `views`、`activity`、`input` 和消息渲染独立声明。SDK 用户可直接把 Plugin 模块交给 City。

Plugin 执行实例可以提供：

- Tool Action。
- Hook。
- System 内容。
- Lifecycle。
- HTTP Route 描述。

Plugin 通过 PluginContext 使用 City 允许的能力。PluginContext 提供受限的 City、Agent、Workspace、Session 与 Turn 句柄；ID 用于稳定身份和序列化，对象句柄用于进程内直接通信。PluginContext 不是宿主控制面，也不是 Agent 或 City 的全量状态容器。

所有 Plugin 都必须先通过 `city.plugins.add(plugin)`、`city.plugins.add(registration)` 或 `CityOptions.plugins` 登记。City 中每个 Plugin ID 只对应一个实例，所有已注册 Plugin 自动提供给所有 Agent；`city.agents.add(agent)` 不接收 Plugin 绑定参数。每个 Plugin 只有一份 City 级宿主配置，City 在创建 Agent/Workspace Context 时把同一配置快照投影为 `PluginContext.config`。Action、Hook、System、Availability 调用始终获得当前执行范围与当前 Plugin 的 PluginContext；Plugin 私有存储由 City 按 Agent/Plugin 分配，Workspace 文件、Shell、env 等能力来自当前 Workspace。

Plugin 生命周期完全归 City，只有 `initialize/dispose` 两个节点。City 在 Plugin 加入时调用一次 `initialize`，移除 Plugin 或关闭 City 时调用一次 `dispose`。Agent 加入或离开 City、Session 创建或结束、Workspace 进入或离开都不会触发 Plugin 生命周期。一次 Session Step 捕获不可变 Hook scope；Plugin 被移除后，新 Step 立即不可见，City 等待旧 Step 释放 execution lease 后才调用 `dispose`。长期连接、Timer、Schedule 与后台 Worker 必须由具体 Plugin 按自己的领域所有权创建和释放，不能套用通用的 Workspace connect 协议。

Plugin 实例在 City 内按 Plugin ID 唯一；同一个实例可以同时服务多个 Agent/Workspace，必须通过
`PluginContext.agent`、`PluginContext.workspace` 和 `PluginContext.session` 区分当前调用范围。需要隔离的
运行数据写入 City 为当前 Agent/Plugin 分配的私有 Storage；City 级连接、缓存和后台 Worker 写入
`PluginLifecycleContext.storage`，不能复制出按 Agent 的 Plugin 实例。PluginContext 在每次 Action、Hook、System 或 Availability 调用时即时投影，不按 Agent/Workspace 长期缓存；Workspace 只是调用资源，不是 Plugin 生命周期边界。

Task 定义、调度注册与执行记录由 TaskPlugin 统一拥有，使用 `PluginLifecycleContext.storage` 中的
`tasks/<task_id>/` 作为唯一事实源。Task 显式保存 `agent_id` 与 `workspace_id` 作为执行目标；scheduler
在 Plugin initialize 时恢复全部启用定义，并只在触发瞬间进入对应 Agent/Workspace 上下文。Task 不写入
Agent/Plugin 私有目录，Agent Session 仍保存在 Agent 自己的 Session Store 中。TaskPlugin 必须以实例级
事务入口串行提交定义变更；运行受理与删除检查共享同一个边界，运行中的 Task 不允许删除。Session 内创建
Task 时，交付目标固定记录原始 `agent_id`、`workspace_id`、`origin_type` 与 `session_id`；重新绑定执行目标
不能改变结果交付目标，跨 Agent/Workspace 投递由 City 使用明确身份定位原始 Session。one-shot 完成只能
对最新且仍匹配本次触发条件的定义做条件更新，不能把触发前的完整快照写回。canonical `task.md` 的读取
或解析错误必须形成可观察诊断，不能被投影成 Task 不存在，也不能阻止其他合法 Task 恢复调度；定义已提交但
scheduler 同步失败时必须分别报告两个事实。释放 scheduler、timer 与已受理执行时，单项失败不能中断其他
资源收口，最终统一聚合错误。

Plugin 只有一个实例和一套 City 生命周期，不再存在独立 main 对象。Plugin 在 `initialize(PluginLifecycleContext)` 中注册宿主管理 action 与 Config action，并初始化自己拥有的 City 级长期资源；`dispose` 负责统一释放。初始化失败的 Plugin 不能进入执行 Registry，但 City 必须保留不可执行的错误快照；显式 `add()` 继续返回失败，由宿主隔离该 Plugin 并继续启动其他主体。宿主的 Powers 目录持续保留在应用 Sidebar，列出带完整 page 或 Config 的 Power。选择后在 Mainview 挂载 Power 自己组织的完整 page，资源详情和编辑通过 `ui.open_view` 在 BayBar 打开。页面通过 Power 级 action gateway 调用宿主管理 action。Config 使用独立 gateway；City 在 Config action 调用时注入该 Plugin 的唯一配置存储。Renderer 是受信任本地 UI 代码，由宿主提供 React runtime、主题与 `ui.components`，但不注入 Desktop controller、Node 或 Electron 对象。

### 4.6 Agent 定义的本地事实源

本地 Agent 定义保存在 `~/.downcity/agents/<agent_id>/`：

- `agent.json`：身份、版本和默认执行配置；不保存 Plugin 实例或绑定关系。
- `SOUL.md`：Agent 跨 Workspace 复用的主体指令。

Plugin 以全局稳定 ID 为身份，定义与 City 级配置保存在 `~/.downcity/plugins/<plugin_id>/`：

- `config.toml`：Plugin 自己拥有的唯一明文配置，目录权限为 `0700`、文件权限为 `0600`。
- `plugin.json`：仅第三方 Plugin 使用，是静态定义、必填 `readme` 路径、图标地址、可选 `main`、`renderer` 入口与安装来源信息的唯一事实源。
- `package.json`：仅第三方 Plugin 使用，声明 `"type": "module"` 并建立明确的 ESM package 边界。
- README：第三方 Plugin 通过 `plugin.json.readme` 声明 Plugin 根目录内的必需 `.md` 用户文档；内置 Plugin 使用 package 随附的 `<plugin_id>.readme.md` 独立资产。两者都由宿主读取文件，不在 TypeScript 定义中保存正文。
- 单文件入口与本地图标：安装清单声明的 `main`、`renderer` 文件，以及 `icon` 指向的 Plugin 根目录内相对资源；源码、TypeScript 配置和构建工具配置不进入 Plugin ID 目录。运行入口必须是 `.js` 或 `.mjs`；Renderer bundle 必须保持 React 与 `react/jsx-runtime` 为宿主外部依赖。

`config.toml` 是宿主维护的 Plugin 唯一配置源；City 在创建 `PluginContext` 时动态投影配置快照。
执行期 Plugin 状态、缓存和私有文件使用 `PluginContext.storage.path/files`，由 City 按 Agent/Plugin
隔离，不按 Workspace 复制；共享 City 资源使用 `PluginLifecycleContext.storage`。Plugin 实例与
生命周期始终由 City 持有，Agent 仅通过 Session 消费其 Tool、System 与 Hook。

`agent.json` 不保存 Plugin 引用或配置；Plugin 是否可用只由 City Registry 决定。Agent 不保存渠道、账号、端点或 Token。一个 City 中每个 Plugin ID 始终只有一个实例和一份宿主配置。需要多账号或多租户时，由具体 Plugin 在自己的配置结构中声明账号集合与选择规则，City 不提供通用命名 Profile。长期资源的隔离键必须来自该 Plugin 的真实领域所有权，例如账号、Agent 或全局连接，不能因为调用包含 Workspace 就默认按 Workspace 创建资源。配置内容结构、校验、凭据投影、编辑 UI 和保存后的资源刷新都由 Plugin 自己管理；配置值必须是 TOML 可表达的 JSON object。内置 Plugin 由宿主登记；第三方 `main` 入口必须默认导出唯一的 City Plugin 实例。

`downcity.db` 继续保存 Workspace 索引、平台设置和 Token，不保存 Agent 或 Plugin 配置，也不保存 Agent-Workspace 绑定。Workspace 与平台设置以明文 JSON 保存，本地隔离依赖数据库文件权限。

当 City 注入本地持久化 Storage 时，Agent 运行状态保存在 `~/.downcity/agents/<agent_id>/`。Session 以 `(origin.type, session_id)` 作为稳定身份，同一 Session ID 可以存在于不同来源分区；`get(session_id, origin_type = "chat")` 必须确定性读取目标分区，禁止跨来源扫描。Session metadata 使用 `v: 2`，必须记录不可变的完整 `origin` 与 `agent_id`，并在创建时传入 Workspace 时记录 `workspace_id`。Group 成员 Session 使用 `group` 来源，Task Plugin 使用 `task` 来源，其他创建方可以直接声明自己的任意非空来源类型，不增加通用 Plugin 包装层。City 默认使用 MemoryStorage，未注入持久化 Storage 时运行状态只存在于当前进程。项目目录中不得创建 `<project>/.downcity`，也不进行旧目录兼容读取或迁移。

Workspace 只保证底层文件和 Shell 安全边界，不为 Plugin 的业务行为负责。Plugin 的业务权限、账号、网络访问与语义校验由 Plugin 或宿主管理。

### 4.7 Shell 只负责命令和进程

Shell 提供统一的命令与长期进程协议。它在构造时显式接收 Sandbox Provider，在绑定 Workspace 时创建并持有具体 Workspace Sandbox，同时持有与 Chat Session 独立的 Shell Sessions。一个 Chat Session 可以创建多个 Shell Session，Shell Session 也不会因 Chat Session 身份而变成一对一资源。Shell 释放时先关闭 Shell Sessions，再停止 Sandbox 计算资源。

Shell 不应该吸收：

- 通用文件系统。
- Session 历史。
- SessionStore。
- 模型、Plugin 或业务配置。
- 所谓全能 `system_handler`。

文件 Tool 和 Shell Tool 都属于 Workspace 能力，但它们是不同执行通道，不能因为都访问本机而合并为同一个 God Object。

### 4.8 控制面属于 CLI/City

以下能力属于宿主控制面：

- 多 Agent registry。
- daemon 启停和身份确认。
- 用户级路径与配置。
- 模型目录、账号和密钥。
- HTTP/RPC Server 装配。
- 默认 Sandbox Provider 的选择与构造。

`@downcity/agent` 应保持为可以独立嵌入任意 Node.js 应用的单 Agent SDK。

## 5. 跨平台设计规范

### 5.1 默认相信 Node.js 的跨平台能力

常规能力优先使用 Node.js 标准 API：

- 文件和目录：`node:fs`。
- 路径：`node:path`。
- 系统信息：`node:os`。
- 网络：标准 `fetch`、HTTP 和 WebSocket。
- Timer、AbortSignal 和事件。
- 普通子进程启动。

不要为 Node.js 已经统一的能力增加 macOS、Linux、Windows 三套实现。

### 5.2 隔离实现只暴露中立协议

容器、microVM 或远程计算环境的差异必须收敛到 Sandbox Provider：

- Provider 负责宿主可用性检查和共享镜像、缓存等基础设施。
- Provider 为每个 Workspace 创建独立可写环境，不能让多个 Workspace 共用同一可写 VM。
- Workspace Sandbox 负责命令启动、停止与显式 reset，不理解 Agent 或 Chat Session。
- Workspace 挂载在 Sandbox 创建时固定完成，不能在单次 exec 中临时扩大宿主可见范围。

平台判断应尽可能出现在 Provider 实现底部。Agent、Session、Message、Store、Plugin 和 Shell contract 不得出现实现平台分支。

### 5.3 Sandbox Provider 独立安装

Sandbox Provider 必须拆分为独立 package，由宿主在构造 Shell 时显式注入。核心 Agent、City 与 Workspace 不依赖具体隔离实现，Shell 只依赖中立协议。当前默认实现使用 microsandbox 的 microVM 与 OCI 镜像，但协议不能绑定 microsandbox 特有类型。

目标使用方式：

```ts
const workspace = new Workspace({
  id: "project",
  path: process.cwd(),
  shell: new Shell({
    sandbox_provider: new MicrosandboxProvider(),
  }),
});

const city = new City({
  workspaces: [workspace],
});
```

替换隔离实现只替换 `new Shell({ sandbox_provider })` 中的 Provider，不改变 City、Workspace 或 Agent 业务代码。

## 6. 安全与开放性的平衡

### 6.1 安全保证下限，不接管全部决策

Downcity 的安全边界负责防止意外逃逸、路径混乱和未审批的高风险执行，但不应把 Agent 限制成无法完成真实工作的封闭系统。

安全策略分为三层：

1. 内核下限：路径规范化、Workspace rooted access、输入校验、审计和生命周期收口。
2. 宿主策略：是否启用 Shell、选择何种 Sandbox、审批模式和外部凭据。
3. Agent 决策：在宿主授予的能力内选择何时调用工具和执行任务。

### 6.2 权限与能力分开

“系统能够做什么”与“当前调用是否允许做”是两个问题。

- Capability 由 Workspace、Tool、City Power、Plugin 和 Shell 提供。
- Policy 由宿主、Sandbox、审批和 Plugin 业务规则决定。

不要为了权限控制复制一套文件系统或创建无业务意义的 RuntimeFileSystem。也不要把所有能力塞进 Shell，只因为 Shell 可以访问系统。

### 6.3 City Power 与 Plugin 的划分

两者都是 City 级能力注册，区别在于能力从哪里来、以及模型怎么用。

**City Power**：

- 能力来源是 City 自己持有的资源：Downtown、当前 Workspace、Session。
- 不需要账号、凭据、第三方安装与设置页。
- 以 `context` / `ai` / `agent` 三个领域 power 暴露给模型，动作 id 为 `组名.动作名`，说明文本统一注入 session system。
- 只读事实（`env`、`sandbox` 等）与会写的能力（`image`、`sound`）用同一套契约，区别在各自动作声明了 `read` 还是 `write`。

**Plugin**：

- 连接外部系统，持有账号、凭据、长连接或后台 Worker。
- 需要安装协议、README、icon 或第三方可替换的实现。
- 需要 Page / Config 这类产品界面。
- 需要参与 `plugin↔plugin` 扩展点（例如 messenger 的 `augmentInbound`）。

当前实现：`context`（`env`、`sandbox`、`workspaces`、`usage` 四个动作组）、`ai`（`image`、`sound`）、`agent` 是 City Power；messenger、task、memory、skill、web 是 Plugin。

能力归 City、触发归 Plugin 的场景（例如入站语音自动转写）通过 `PluginContext.city.powers.run_action()` 调用 City Power 的动作，不把触发逻辑搬进 City。

### 6.3 host 执行必须显式

Shell 只有 `sandbox` 与 `host` 两种执行目标。`sandbox` 是默认值；请求完整宿主执行时必须满足：

- 调用方显式请求。
- 原因可记录。
- 宿主可以审批或拒绝。
- 行为进入审计。
- 失败时默认不执行。

安全不能依赖提示词或 Agent 自觉，必须由执行边界落实。

## 7. 公开 API 规范

### 7.1 公开面必须最小

package 根入口只导出用户真正需要并承诺维护的能力。内部 router、runtime runner、路径 helper 和装配细节不应因为测试方便而进入根导出。

判断是否公开时需要回答：

- 用户是否需要直接调用它？
- 它是否具有稳定语义？
- 是否存在更高层 facade？
- 公开后是否迫使用户理解内部装配？

### 7.2 命名统一

Downcity 自有的变量、函数、方法、参数和协议字段统一使用 `snake_case`。

- 类型和类使用 `PascalCase`。
- 常量可以使用 `UPPER_SNAKE_CASE`。
- 第三方协议字段保持第三方原始命名，不能擅自改写。
- HTTP、RPC、持久化结构只要由 Downcity 定义，也必须使用 `snake_case`。

公开命名应由自动测试守护，不能只依赖人工搜索。

### 7.3 不保留无价值的兼容层

本项目处于直接演进阶段。API 设计发生变化时：

- 直接迁移所有仓库内调用方。
- 删除旧类型、旧方法和旧导出。
- 更新测试、模板和用户文档。
- 不增加 deprecated alias、双字段解析或永久兼容分支。

只有明确存在独立发布节奏或外部协议迁移窗口时，才设计版本化兼容方案。

### 7.4 Context 只投影必要能力

Context 不应该成为隐式 Service Container。

新增 Context 字段前必须确认：

- 使用者是否真的需要它。
- 是否可以通过更明确的 facade 完成。
- 字段是动态 getter 还是稳定快照。
- 是否暴露了不属于该使用者的控制能力。

PluginContext 只服务 Plugin；宿主直接依赖 Agent，不获取 PluginContext。

## 8. 数据、存储与恢复

### 8.1 Store 是领域能力，不是第二个资源容器

Store 基于 City 提供的底层 Storage 原子能力实现 Agent/Session 结构化持久化。Store 与 Workspace 的关系是：

```text
City 提供项目外的 Storage（默认 MemoryStorage）
  → Agent 解释 agents/<agent_id> 业务范围
  → SessionStore 定义 Session 集合存储语义
  → SessionStorage 定义单个 Session 的状态、消息与派生数据事务边界
```

Store 只能使用 City Storage，不能使用项目 FileSystem。项目 Tool 不能读取或修改 Session、system snapshot、日志和 Plugin 私有状态；需要内部持久化能力的 Plugin 使用 City 分配的私有 `storage` 端口。

### 8.2 持久化必须服务于恢复

不能只保存最终展示结果。需要根据恢复目标保存：

- canonical messages。
- 运行中草稿。
- Metadata 与版本。
- action 和 approval 状态。
- compact 派生边界与 summary。

每一种持久化状态都必须说明崩溃发生在写入前、中、后时如何恢复。完整 system 文本不持久化或恢复，每个 Turn 从当前配置组装内存基线。

### 8.3 写入必须具备明确原子语义

涉及状态迁移时，优先使用：

- 临时文件加原子替换。
- sequence/revision。
- 文件锁或数据库事务。
- 幂等提交。
- 可重建索引。

不能让多个模块各自用“先读后写”维护同一份关键状态。

## 9. 失败处理与稳定性

### 9.1 失败必须属于正确边界

- 模型 Provider 错误由 Executor/恢复策略处理。
- Message 写入失败由 SessionMessages 暴露并阻止伪完成。
- Plugin lifecycle 失败由 City Plugin Runtime 隔离和记录。
- Shell/Sandbox 启动失败由 Shell 返回明确错误，不能静默降级为 host。
- daemon 身份不一致由 CLI 拒绝终止进程。

不要在错误的上层使用大范围 `catch` 隐藏下层不变量破坏。

### 9.2 区分业务失败与系统失败

Plugin action 返回 `success: false` 是业务结果，不等于 Plugin runtime 损坏。只有 lifecycle、协议或执行基础设施失败，才应该改变 Plugin 健康状态。

同理，用户取消、审批拒绝、超时和 Provider 错误必须保持不同语义，不能全部压成普通字符串异常。

### 9.3 不允许危险的静默回退

以下回退默认禁止：

- Sandbox 不可用时转 host。
- 指定模型不可用时静默换模型。
- Store 写入失败后仍报告成功。
- 无法验证 daemon 身份时仍发送 kill。
- 路径无法确认时回退到当前进程目录。

回退只有在结果等价、可观察且不会削弱安全边界时才允许。

## 10. 代码组织规范

### 10.1 文件表达单一职责

文件名、导出能力和模块注释必须能共同说明该文件的职责。

- 每个模块必须有文件级注释。
- 关键设计节点使用中文注释解释“为什么”。
- 不用注释重复代码表面行为。
- 模块达到约 800–1000 行时必须审视并按职责拆分。
- 类型集中在 `types/`，每个字段必须有详细注释。
- 避免动态导入，依赖关系应尽可能静态可见。

### 10.2 拆分按职责，不按代码长度平均切块

合理拆分示例：

- codec、storage、runtime、policy、factory。
- query、command、lifecycle。
- protocol type 与 implementation。

错误拆分示例：

- `Utils1.ts`、`Utils2.ts`。
- 只为减少行数创建没有语义的 helper 文件。
- 把同一个状态机拆到多个互相修改内部状态的模块。

### 10.3 避免过早通用化

只有出现稳定重复模式时才提取通用能力。两个外形相似但业务不变量不同的流程，不应为了复用而共享抽象。

优先允许少量清晰重复，也不要创建难以解释的泛型框架。

## 11. Bug 修复与重构方法

### 11.1 先定位不变量被谁破坏

诊断 Bug 时依次确认：

1. 期望保持的不变量是什么。
2. 哪个对象应该维护这个不变量。
3. 当前状态为什么能绕过它。
4. 问题是局部实现错误，还是职责放错位置。
5. 修复后如何自动防止复发。

不要从报错行直接添加条件分支。报错行通常只是错误状态最终暴露的位置。

### 11.2 优先修正模型，不做补丁堆叠

出现以下信号时，应考虑重构：

- 同一字段在多个对象同步。
- 同一平台判断分散在多个业务模块。
- 新需求总要修改一个无关的 Manager/Context。
- 为绕开生命周期问题不断增加 flag。
- 一个 Bug 修复需要同时添加多个 fallback。
- 测试必须深入修改私有状态才能构造场景。

重构目标是删除错误概念或恢复正确边界，而不是简单把代码移动到新目录。

### 11.3 大改先设计再实施

可能影响多个模块、公开 API 或持久化协议时，先输出设计方案并确认：

- 当前问题与根因。
- 目标心智模型。
- 职责和依赖变化。
- 删除、新增和迁移的公开能力。
- 数据与失败语义。
- 测试和文档范围。
- 明确不做的内容。

确认后一次完成完整迁移，不留下永久双轨结构。

## 12. 测试与验证规范

### 12.1 测试不只验证结果

关键测试需要覆盖：

- 边界：路径、权限、平台、package 和 Context。
- 不变量：唯一事实源、顺序、原子提交和身份确认。
- 生命周期：ready、running、stop、dispose 和崩溃恢复。
- 失败语义：拒绝、取消、超时、业务失败和系统失败。
- 公开 API：导出、命名、字段和用户示例。

### 12.2 测试真实公开入口

package 行为测试优先使用编译后的公开入口，确保测试内容与用户安装后的行为一致。内部算法可以直接测试源码模块，但不能因此把内部能力暴露到根入口。

### 12.3 自动守护架构规则

适合自动化的规范必须进入测试或静态检查，例如：

- 公开 API 命名。
- 根导出范围。
- package build。
- 跨 package typecheck。
- 平台 package 安装边界。
- 文档代码示例中的旧 API 扫描。

人工评审应集中在意图和边界，而不是重复检查机器可以判断的格式。

### 12.4 验证顺序

推荐顺序：

```text
定向 typecheck
  → 定向单元/集成测试
  → 消费 package typecheck
  → 全仓 typecheck
  → Homepage build（用户文档变化时）
  → patch build
  → git diff --check
```

平台能力无法在当前系统验证时，必须明确记录，并交给对应平台 CI 验证，不能用本机模拟成功代替。

## 13. 文档规范

文档分为两类：

- `private/apps/homepage/content/`：只写用户需要理解和调用的内容。
- `docs/`：写架构、工程决策、PRD、迁移和开发规范。

公开 API 或用户可见行为变化时，必须同步 Homepage。内部设计变化应同步相关架构文档，避免文档继续描述已经删除的对象和调用方式。

文档示例属于 API 测试的一部分。代码已经迁移但示例仍使用旧 API，视为迁移未完成。

## 14. 版本与提交规范

### 14.1 版本递增

package 公开能力、SDK API 或用户可见行为变化时，按影响范围运行 patch 脚本：

- Agent：`pnpm agent:patch:build`
- City：`pnpm city:patch:build`
- City 与 Agent：`pnpm patch:build -- --agent --city`
- CLI：`pnpm cli:patch:build`
- 多 package：按实际影响范围显式指定，例如 `pnpm patch:build -- --agent --services --database-d1`
- 仅验证：显式指定范围并使用 `pnpm patch:build -- --no-bump --agent --services`

只有对外能力实际发生变化的 package 才递增版本。构建脚本可以自动补齐依赖 package 进行验证，但依赖被构建不代表它也需要递增版本。

不能手工只改版本号而跳过构建。

### 14.2 提交边界

一次提交应表达一个完整意图：

- 代码、测试、类型、文档和必要版本号一起提交。
- 只 stage 本次任务相关文件。
- 提交前执行 `git diff --check`。
- 提交后确认工作区没有遗漏本次文件。
- commit message 使用明确 scope 和行为，例如 `refactor(agent): clarify workspace ownership`。

## 15. 禁止的反模式

以下做法默认不接受：

- 为未来假设创建当前没有使用价值的公共抽象。
- 用 Host、Context、Manager 或 Service Container 隐藏真实依赖。
- 让 Shell 成为文件、存储、配置和系统能力的总入口。
- 在 Agent/Session 业务层散布操作系统判断。
- 复制状态并依赖多个模块保持同步。
- 为了向后兼容保留双 API、双字段和双执行路径。
- Sandbox 失败时静默降级。
- Store 写入失败后继续报告成功。
- 只修改实现而不迁移测试、模板和用户文档。
- 通过根导出暴露内部 helper 以方便测试。
- 通过新增布尔 flag 修复职责错误。
- 用全局字符串替换修改第三方协议字段。
- 用“以后可能需要”作为增加复杂度的唯一理由。

## 16. 设计评审清单

提交设计或代码前，逐项回答：

### 意图

- 这个能力解决的真实问题是什么？
- 是否能用一句话描述新增对象的职责？
- 这是当前需求，还是对未来的猜测？

### 边界

- 状态和资源由谁拥有？
- 生命周期跟随谁？
- 失败由谁处理？
- 下层是否被迫理解上层业务？
- 是否引入了没有独立语义的中间层？

### 数据

- 唯一事实源在哪里？
- 是否复制了可变状态？
- 写入是否原子、幂等、可恢复？
- 状态变化在哪个检查点生效？

### API

- 能否通过现有 facade 完成？
- 根入口是否保持最小？
- Downcity 自有命名是否全部 snake_case？
- 类型字段是否有详细注释？
- 是否完整删除了旧 API？

### 跨平台与安全

- Node.js 是否已经解决这个问题？
- 平台差异是否位于最底层 Adapter？
- 失败是否会削弱安全边界？
- 权限策略和能力实现是否解耦？

### 验证

- 是否覆盖正常、失败、取消和恢复路径？
- 是否测试真实 package 入口？
- 是否同步消费 package、模板和文档？
- 是否运行正确的 patch build？

## 17. 最终判断标准

一个好的 Downcity 设计通常具有以下特征：

- 用户只需要理解少量稳定概念。
- 每个对象都有明确意图和生命周期。
- 状态有唯一事实源。
- 依赖从组合层指向能力层，不反向渗透。
- 平台差异被限制在 Shell/Sandbox 等底层边界。
- 安全提供不可绕过的下限，同时保留宿主和 Agent 的决策空间。
- 公开 API 小、直接、一致，没有兼容残留。
- 失败可观察、可恢复，不通过危险回退掩盖。
- 新需求通常可以在所属领域内完成，而不需要修改全局容器。
- 删除错误概念后，代码总量和理解成本会一起下降。

最终原则可以归纳为：

> 从意图出发确定职责，以所有权建立边界，以最小组合控制复杂度，以单一事实源保证稳定，以底层 Adapter 隔离平台差异，以自动验证守住公开契约。
