# Worker Block 项目存储与升级

## 哪一份代码生效

新工程使用 `index.ts`，具名导出只读 `actions`；辅助模块留在 `src/`。本机完成审批安装后，`blocks/<id>/block.toml` 保存工程描述、入口、依赖和文件清单，`index.ts` 与辅助文件是可编辑副本。预览仅记录待审版本，不注册 Block。手工写入文件、复制另一个目录、改写版本字段或删除文件都不能发布、停用或恢复 Block。

生效版本由原有 ProjectStore 的 `generated/catalog` 记录决定。默认本机 Provider 使用 `city.db` 的 `downcity_records` 表，作用域仍是 `city/generated`。历史版本、作者、已批准快照和启停指针一起条件提交；不保存预览样例或结果。外部 `records()` 和 `scope.records` 优先，纯文件后端保留加锁的 `catalog.json`。不提供文件能力的宿主只保存记录。记录保存的是批准后的版本，不是每次审批交互的完整审计日志。

## 如何编辑

1. 用 `city.blocks.inspect({ id, version })` 核对生效版本、完整文件和受影响规则数。以 `block.toml` 的 `files` 清单为准，不要递归打包整个目录。旧辅助文件可能仍在，`data/`、`.runtime/` 和配置不属于工程源码。
2. 还原 `project = { name, files, reads, instructions? }`。`entry` 是副本路径，`source_entry` 是原工程的虚拟路径。旧 `src/block.ts` 映射到本机 `index.ts`，提交旧工程时仍把内容放回原键；切换成新键需要调整相对导入并重新审批。`package_json` 保存原始 `package.json` 文本，不在宿主安装依赖。`kind = "legacy-body"` 是旧函数体，只能按历史版本运行；若要编辑为新工程，先改成具名导出的模块再预览。
3. 对完整工程调用 `preview`，提供每个 Action 的样例及只读依赖替身。核对结果后通过 `install` 或 `update` 审批，更新同时核对 `expected_version` 与 `affected_rules`。单独检查绑定旧版本的 Hook；不会自动转绑。
4. `disable` 停用，`enable` 只恢复指定的停用版本；`remove` 撤销指针但保留历史和文件。不要用删除文件替代这些操作。

提交先更新记录，再按文件逐一原子写入副本。存在手工草稿、路径冲突或写入故障时，生效版本与磁盘副本可能不同。先备份副本，再根据 `inspect` 合并；不要在更新过程中并行保存同一目录。多文件写入不是跨文件与数据库的单一事务。独立的本机/Git 扩展仍走原宿主加载链，勿与 Worker 共用同一 ID。

## 旧库升级与回退

先停止所有旧实例，离线备份整个数据根。首次启动仅在对应本机记录缺失时校验并导入旧 `city/generated/catalog.json`，保留原件与已有摘要；存在记录时绝不与旧文件合并。损坏或矛盾的目录不会被当作空库。首次启动后，核对激活、停用和 Hook 绑定，再恢复自动化。新旧版本不能同时对同一数据根提供服务。不要单独删除 `city.db` 或只还原旧 catalog；这可能恢复已停用版本及旧投递游标。回退先停新实例，再在隔离副本核对全部变更与投递记录。

## 工作区业务记录

[库存工程](../packages/city/examples/inventory.mjs) 使用 `resources.records` 声明集合。`fixtures` 只用于预览。正式数据按安装标识和 Workspace 隔离；目录快照保存安装标识、授权代次、每个 Agent 的可用动作及独立的工作区页面授权，源码副本不承载授权或业务记录。升级要求集合结构相同，保留记录并清空授权；停用后可启用同一版本。移除不清除数据，同名重装不会接管原记录。

存储端必须支持 `StorageRecords.atomic_if(checks, changes)`。同一事务核对目录快照、所有已读记录及回执不存在，全部匹配才写入一条新修订与操作回执。缺失记录由 `undefined` 表示，与 JSON `null` 不同。本机 SQLite 提供此能力。缺少条件事务的 Provider 可预览，安装记录工程时会返回 `project_conditional_storage_required`。目录变动也可能使待确认计划失效，需重新读取并确认。

`views` 保存在工程入口源码的批准快照中。Desktop 的页面授权 `page_grants` 只对本机用户和对应工作区有效，撤权不删除记录。重启或同版本启用后保留授权，旧页面实例的调用代次失效；升级时清空页面和 Agent 两类授权。页面与 Work 共用条件提交，表单还检查固定的目标主键和编辑前快照。页面刷新只广播 Block ID，不携带业务记录。
