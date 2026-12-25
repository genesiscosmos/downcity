# Execution Module

`model/` 是模型请求与 Tool Loop 的低层内核；Session 级编排在 `session/runner/`。普通 SDK 用户只通过 `Session` 调用它。

完整 Session Runtime 设计见 [`docs/session-runtime-architecture.md`](../../../../docs/session-runtime-architecture.md)。

## 边界

- `Session` 拥有输入队列并创建 Command；`SessionLoop` 负责消费、Turn Handle 与 Assistant Message 收口。
- `SessionTurnContext` 从 Turn 创建起唯一拥有取消信号、Step 快照和执行期资源。
- `SessionComposer` 根据只读 Session 快照组装 system、messages 和 tools。
- `StepInput` 是 SessionLoop 的「输入环境」：刷新 Hook、请求 Composer 组装、冻结并套用 system、绑定工具执行上下文。
- `SessionExecutor` 负责模型请求、Tool Loop、续写恢复、上下文超限重试与真实 usage 观测；它只对外提供 `execute()`，Step 输入由回调提供。
- `ModelRequestRunner` 唯一拥有普通模型请求的五次重试、退避和逐次失败通知。
- `SessionMessages` 是 Message 唯一事实源；执行层不写文件、不持有 Store。

## 执行关系

```mermaid
flowchart LR
    Loop["SessionLoop"] --> Context["SessionTurnContext"]
    Loop --> Assembly["StepInput"]
    Assembly --> Composer["SessionComposer"]
    Composer --> Input["system + messages + tools"]
    Context --> Executor["SessionExecutor"]
    Input --> Executor
    Executor --> Request["ModelRequestRunner"]
    Request --> Step["ModelStepRunner"]
    Step --> Model["ModelClient"]
    Executor --> Tools["Tools / Plugins"]
    Model -->|"ModelStreamEvent"| Step
    Step --> Request
    Step -->|"ModelStreamEvent / Tool Result"| Context
    Context --> Messages["SessionMessages"]
```

每个模型 Step 前，`SessionLoop` 先消费排队的 Steer 和状态 Command。`StepInput` 随后捕获最新 effective state，并调用 Composer 生成完整 Step 输入。

```text
Session.prompt()
  -> SessionLoop 持久化 canonical User Message
  -> StepInput 捕获只读 Session 快照
  -> SessionComposer.compose()
  -> SessionModelMessages: SessionMessage -> ModelMessage
  -> SessionExecutor.execute()
  -> Downtown / Provider 返回 ModelStreamEvent
  -> SessionAssistantOutput 直接更新 canonical Assistant Message
  -> SessionMessages 持久化并发布 Mutation
```

## 旧 Composer 去向

过去的四个独立 Composer 不再构成执行管线：

| 旧能力 | 当前归属 |
| --- | --- |
| `SystemComposer` | `DefaultSessionComposer.compose()` + `SessionSystem` |
| `HistoryComposer` | `SessionComposer.compose()` + `SessionModelMessages` |
| `ContextComposer` 的 tools | `Session` 装配 + `SessionComposer.compose()` |
| `ContextComposer` 的 Step Callback | `SessionLoop` + `StepInput` |
| `ContextComposer` 的 fallback Assistant | `SessionExecutor` + `ContextRetry` |
| `CompactionComposer` | `ContextManager.compact()` + `session/context/compact/` 内的规划、执行与 Checkpoint |

Composer 使用只读快照组装当前 Step 的 system、messages 和 tools，Session 负责 Turn、Message 和 Action 生命周期。

## Context advance

```mermaid
flowchart TD
    A[Session] --> B[ContextManager.compact]
    B --> C[SessionComposer.advance_context]
    C -->|默认实现| D[CompactExecutor]
    D --> E[CompactPlanner]
    D --> F[CompactCheckpoint]
    F --> G[SessionStorage 事务提交]
```

默认实现返回 `CompactResult`，Session 根据终态更新 Action，诊断回调只记录指标。自定义 Composer 可以用布尔值报告是否推进。所有实现都应保留 canonical history。

## 目录

```text
model/
  ModelGenerate.ts          共享的一次性模型生成入口
  ModelRequestRunner.ts     单次模型请求的重试与失败通知
  ModelStepRunner.ts        单个 Tool Loop Step 的模型调用
  ModelStreamConsumer.ts    模型流消费
  ModelStreamFailure.ts     模型流错误分类
  messages/                 Session 与 Model Protocol 消息转换
  prompts/                  默认 core system prompt 资产

types/model/
  ModelRequest.ts           模型请求失败上报契约

types/turn/
  SessionTurnContext.ts     一个 Turn 的执行上下文
  SessionAssistantOutput.ts Turn 的 Assistant 输出端口

session/input/
  StepInput.ts             每步模型输入与冻结 system
  SessionSystem.ts         默认 system block 组装
  SessionHooks.ts          Hook 运行类
  SessionHookPoints.ts     Hook 检查点目录
  composer/                Composer 实现与基础指令组装

session/context/
  ContextManager.ts        每个 Session 的上下文推进和冷却
  ContextBudget.ts         输入计量、输出预留及请求预检
  ContextPolicy.ts         压力、选区目标与候选验收
  measurement/             文本和图片估算、前缀匹配、缓存观测
  projection/              普通请求与候选共用的历史和消息投影
  compact/                 选区、分批生成与 Checkpoint 提交

session/runner/
  SessionExecutor.ts               模型请求、Tool Loop 与上下文推进重试
  ToolLoopLimits.ts                Step 上限与边界提示
  ToolLoopDecision.ts              是否继续下一轮的纯决策
  AssistantParts.ts                Assistant 产出读取与诊断
  ModelFailure.ts                  模型调用错误归一化
  ContextRetry.ts                  推进上下文后重试整轮
```
