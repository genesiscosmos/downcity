# Task 的 Agent 生命周期端口

`TaskPower.agent_resources` 实现 `AgentResourceOwner`，由 Task 解释自己的定义、存储和执行占用。宿主只收集端口，不需要了解 `task.toml`、目录位置或 Task 队列。运行时检查使用当前 `PowerStorage.files`，没有依赖本地文件系统实现。

## 事实与门禁

`inspect(agent_id)` 读取正式定义的执行者、显式选择来源、结果交付三类引用，返回 `task_id` 与 `executor/source/delivery` 角色。损坏或不可读定义返回有资源身份的 `unknown`；没有固定的 `write_gates_unverified` 阻断。检查不创建 Task 目录，不枚举执行产物，不恢复 Session。

真实占用分别报告为 `mutation`、`writing`、`preparing`、`scheduling`、`running`。定义回调尚不知道目标时，短暂保守占用任一 Agent；preparation 在 catalog 读取前占用任一 Agent，读取后关联 catalog 候选与原定义中的 Agent。模型可能从候选中选择执行者，因此不能只检查当时尚为空的 `task.agent_id`。执行占用使用受理时快照，一直持续到产物、状态结算和交付全部结束。

`guard()` 在第一个 await 前关闭目标 Agent 的新引用提交与执行受理。释放支持嵌套和幂等。已有写入及准备不在 guard 中等待，以真实 busy 证据使本次删除退出，避免在宿主 coordinator 内等待另一条需要该 coordinator 的操作。inspect 保留扫描起点和结束时的占用证据，已在扫描期间完成的写入也不会漏报。

每次最终提交先持有 owner 占用，再通过生命周期宿主 `system.list_agents()` 核对所有引用仍存在，并在目录读取后复查门禁。占用覆盖随后文件写入的全部 await。guard 释放后，旧 catalog 或旧定义仍需经过新的存在性检查。定义事务本身允许运行，目标引用写入由 Store 门禁拒绝；删除 A 不会阻止 B 的任务结算与调度。

已经受理的运行可以继续结算同一 Task，条件是提交引用为该运行已持有引用的子集。此时不会受删除 guard 打断，但仍核对宿主存活性，并持有独立 writing 占用直至提交完成。运行占用与写入占用连续衔接，删除检查仍得到 busy；新增引用及新运行没有这个例外。

## 已覆盖入口

| 入口 | 保护位置 |
| --- | --- |
| Agent create/update/status、宿主 tasks.create/update/status、workspace 定义工作动作 | `definitions.mutate` 登记在途短事务；所有 `writeTask` 在最终提交时检查引用和存活性 |
| capture/revise/generate，以及启动恢复中的定义写回 | 共用 repository 与 `writeTask`，提交前核对来源和交付引用 |
| preparation 排队、catalog 解析、长模型计算、delegating/ready/failed 提交 | 真实 preparation 占用涵盖整个过程，最终提交仍重新读取宿主；删除不等模型 |
| 手动和定时 `runTaskDefinition` 受理 | 定义事务与工作状态提交之后，同步以定义快照取得 execution 占用，再登记后台执行 |
| TaskRunner agent/script、产物、执行状态结算、结果交付 | 同一个 execution 占用持续到后台闭包结束 |
| 宿主 `tasks.run`、`workspace.run` | 在调用宿主前检查当前引用与存活性，占用跨越整个宿主调用 |
| Scheduler cron/time 触发、提醒、失败记录、one-shot 完成 | 触发读取定义后取得 scheduling 占用，调用宿主前核对存活性；写回共用 Store |
| Power dispose 后持有的旧 Store/repository | owner 关闭后拒绝新提交；其他组件释放失败时仍关闭 owner |

## 集成边界与限制

- 宿主必须持有 guard，覆盖最终 inspect、删除提交和运行实例失效的整个阶段；遇到 `blocked/unknown` 不得继续删除。这是该端口与删除编排的共同契约。
- `system.list_agents()` 必须返回宿主当前的权威 Agent 目录。Task 不解释宿主配置或自行访问 registry。宿主 pending deletion、跨进程独占、其他 Power 和 UI 报告仍由 Main 集成。
- 独立离线 Store 没有生命周期宿主，不安装运行时门禁；离线写入必须由宿主的独占机制保护。另造 Storage 句柄或直接修改底层文件也不在运行时端口的支持路径内。
- catalog 尚未确定的 preparation、未知目标的短定义回调会保守报告 busy，可能使无直接引用的删除暂时退出；这是有期限的真实占用，不是永久 unknown。
- 已归档的执行产物、授权快照与 Task facts 是历史记录，不作为可运行定义强引用扫描；后续重放它们的 owner 必须在自己的受理/提交边界检查生命周期。

## 验证

最新源码的 powers typecheck 通过：

```sh
pnpm exec tsc --noEmit
```

15 项定向回归全部通过。最终验证将当前 Task 源码转译到 `os.tmpdir()` 的独立产物副本运行，没有再次 build/clean 共享 powers 产物。Main 统一构建后可执行：

```sh
node --test scripts/task-agent-resources.test.mjs
```

定向回归使用 `os.tmpdir()` 独立夹具、假宿主及确定性交错，覆盖端口注册、引用角色、损坏定义、同步/嵌套 guard、旧宿主快照、旧模型 catalog、在途写入、扫描期间完成写入、换执行者、运行受理、宿主运行入口、Scheduler、无关 Agent 的结算、guard 期间已受理运行的原引用结算、静态离线 reader 无副作用，以及关闭后的旧句柄。

此前扩展运行原有 `scripts/task-power.test.mjs` 得到 10 通过、4 失败。在另一份临时目录将本轮修改的 Task 模块替换成 HEAD 源码转译结果后，复现同样四个失败测试：释放失败后的生命周期清空、自动调度恢复超时、交付测试使用不存在的 `session.origin.category`、关闭测试缺少已受理结果。释放失败测试在本轮会因直接调用私有 execution coordinator 未传定义快照而更早报错；这些旧测试不作为本轮通过证据，也未在本任务扩大修复。
