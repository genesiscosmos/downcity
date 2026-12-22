# Hook 定义、审批与恢复

本地 City 在 `agents/<agent-id>/hooks/<rule-id>.toml` 展示规则。文件可读、可作草稿，不是授权凭证。创建、编辑、移动、删除文件都不会直接改变正在运行的规则。只想停用规则时，先用 `hooks.list` 核对当前规则，再提交 `paused = true` 或移除请求并完成审批；不要只删文件。

```toml
id = "morning"
workspace_id = "demo"
action = "整理今天的待办"
paused = true

[on]
watch = "clock.daily"
time = "09:00"
timezone = "Asia/Shanghai"
```

## 修改与审批

将草稿中的完整规则作为 `hooks.save` 的 `rule`，不要传本机文件路径。更新时提交 `hooks.list` 返回的 `expected_version`。Desktop Chat 保存和移除都需要用户批准；SDK 宿主负责自己的授权边界。Power 目标中的 `action.version` 是已固定的目标版本，不是规则版本，不能省略或自动换成最新版。包含 `null` 等不能无损表示为 TOML 的字段会用 `on_json` 或 `action_json` 保存，提交前还原为相应的 JSON 值。

本机 `city.db` 用既有 `downcity_records` 协议保存每个 Agent 的生效快照、规则版本、游标和运行索引；不是另一个配置注册库。它保存审批后的生效状态，不是所有历史审批请求的审计日志。已注入记录服务时沿用其 `hooks/rules` 键，不额外切换到 SQLite。纯文件或内存 Provider 仍可使用锁保护的 `rules.json`；仅记录宿主没有文件视图。

权威条件写入在前，TOML 投影在后。手改或无法确认归属的文件保留原样，可能与生效状态不同；请以 `hooks.list` 为准。写文件失败时不重复提交规则，重启会补齐缺失文件。若需要恢复标准文件，先备份并移走手工草稿，再重启。运行进度不写入 TOML。

## 旧版本切换

停止旧进程并离线备份整个数据根。首次打开本地记录时，校验旧 `rules.json`，仅在该 Agent 的记录不存在时导入，保留原文件、版本、游标与投递历史。损坏的数据拒绝载入；已存在的空记录表示确实没有规则，不重新导入。不要并行启动旧版本，也不要单独删除 `city.db` 或仅恢复旧 JSON，这会丢失后续投递进度，甚至恢复已撤销规则。回滚前必须先停新进程，核对已投递项和旧计划，避免重复执行。外部记录服务间的迁移需要显式转移对应作用域，不自动合并多份历史。
