# Worker Power 项目存储与升级

## 哪一份代码生效

新工程使用 `index.ts`，具名导出只读 `actions`；辅助模块留在 `src/`。本机完成审批安装后，`powers/<id>/power.toml` 保存工程描述、入口、依赖和文件清单，`index.ts` 与辅助文件是可编辑副本。预览仅记录待审版本，不注册 Power。手工写入文件、复制另一个目录、改写版本字段或删除文件都不能发布、停用或恢复 Power。

生效版本由原有 ProjectStore 的 `generated/catalog` 记录决定。默认本机 Provider 使用 `city.db` 的 `downcity_records` 表，作用域仍是 `city/generated`。历史版本、作者、已批准快照和启停指针一起条件提交；不保存预览样例或结果。外部 `records()` 和 `scope.records` 优先，纯文件后端保留加锁的 `catalog.json`。不提供文件能力的宿主只保存记录。记录保存的是批准后的版本，不是每次审批交互的完整审计日志。

## 如何编辑

1. 用 `city.powers.inspect({ id, version })` 核对生效版本、完整文件和受影响规则数。以 `power.toml` 的 `files` 清单为准，不要递归打包整个目录。旧辅助文件可能仍在，`data/`、`.runtime/` 和配置不属于工程源码。
2. 还原 `project = { name, files, reads, instructions? }`。`entry` 是副本路径，`source_entry` 是原工程的虚拟路径。旧 `src/power.ts` 映射到本机 `index.ts`，提交旧工程时仍把内容放回原键；切换成新键需要调整相对导入并重新审批。`package_json` 保存原始 `package.json` 文本，不在宿主安装依赖。`kind = "legacy-body"` 是旧函数体，只能按历史版本运行；若要编辑为新工程，先改成具名导出的模块再预览。
3. 对完整工程调用 `preview`，提供每个 Action 的样例及只读依赖替身。核对结果后通过 `install` 或 `update` 审批，更新同时核对 `expected_version` 与 `affected_rules`。单独检查绑定旧版本的 Hook；不会自动转绑。
4. `disable` 停用，`enable` 只恢复指定的停用版本；`remove` 撤销指针但保留历史和文件。不要用删除文件替代这些操作。

提交先更新记录，再按文件逐一原子写入副本。存在手工草稿、路径冲突或写入故障时，生效版本与磁盘副本可能不同。先备份副本，再根据 `inspect` 合并；不要在更新过程中并行保存同一目录。多文件写入不是跨文件与数据库的单一事务。独立的本机/Git 扩展仍走原宿主加载链，勿与 Worker 共用同一 ID。

## 旧库升级与回退

先停止所有旧实例，离线备份整个数据根。首次启动仅在对应本机记录缺失时校验并导入旧 `city/generated/catalog.json`，保留原件与已有摘要；存在记录时绝不与旧文件合并。损坏或矛盾的目录不会被当作空库。首次启动后，核对激活、停用和 Hook 绑定，再恢复自动化。新旧版本不能同时对同一数据根提供服务。不要单独删除 `city.db` 或只还原旧 catalog；这可能恢复已停用版本及旧投递游标。回退先停新实例，再在隔离副本核对全部变更与投递记录。
