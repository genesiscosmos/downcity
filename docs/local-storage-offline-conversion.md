<!-- 本地产品配置库 v0 → v1 的显式离线转换、数据保留与恢复说明。 -->
# 本地配置库离线转换

Desktop 启动提示 `local_storage_format_mismatch` 时，本地 `downcity.db` 尚未使用当前配置格式。退出使用同一数据目录的 Desktop、CLI City 宿主后，再运行转换。启动应用或读取历史不会自动迁移数据。

在包含已构建 City 的 Downcity 源码仓库中执行：

```sh
# 默认仅预检，不改业务数据库，也不创建备份。
node scripts/convert-local-storage.mjs --root "$HOME/.downcity"

# 预检通过后显式转换。
node scripts/convert-local-storage.mjs --root "$HOME/.downcity" --apply
```

如果使用同时包含 `public/` 和 `private/` 的工作区，从工作区根目录运行时将脚本路径改为 `public/scripts/convert-local-storage.mjs`。Windows PowerShell 使用 `$HOME` 与所需的数据目录路径。

省略 `--root` 时采用 `DC_PLATFORM_ROOT`，未设置时采用用户目录下的 `.downcity`。脚本需要支持 `node:sqlite` 的 Node.js，并依赖已构建的 City；源码工作区可以先运行 `pnpm patch:build -- --no-bump --city --no-global-install`。

转换工具只接受格式标识和版本均为 0、且四张配置表及其索引与当前定义一致的来源库。未知版本、表结构差异、完整性或外键错误会终止转换。存在活动宿主或其他写入者时同样拒绝操作。

工具取得数据根独占租约及数据库写事务后，先通过 SQLite 备份接口生成完整备份，包含已提交但尚未 checkpoint 的 WAL 数据。备份保存在数据根的 `local-storage-v0-backup-<随机后缀>/downcity.db` 中，目录权限为 `0700`、文件权限为 `0600`。同目录的 `receipt.json` 保存来源路径、全部表行数、内容摘要和目标格式；`verified_copy` 表示副本验证完成，是否已提交以原库当前格式为准。

完整性、全部表定义及逐表内容摘要核对通过后，脚本在副本上转换并复核。最后只在原库同一事务中更新 `application_id` 和 `user_version`，不替换数据库文件，也不改写业务记录。成功返回 `converted`；重复执行返回 `already_current`，不重复备份。

Workspace、Group、设置、访问授权、扩展登记和所有旧表原样保留。Agent 文件、附件和独立数据库不在本次转换中改动。**旧 Agent / Case 历史不会自动成为新 Workspace Work，也不保证在新 Work 页面显示。** 历史到 Work 的映射需要独立转换方案。

成功后重新打开 Desktop。如果需要恢复，先退出所有使用该根目录的宿主，并完整保留当前数据库和对应 WAL 等文件，再用备份恢复；不要在应用仍运行时覆盖数据库，也不要将旧 WAL 留给恢复的备份库。备份恢复的是旧格式，需要旧版程序或后续显式转换才能使用。


## Work 历史转换

配置库标记转换与正文历史转换是两个独立步骤。Work 历史使用：

```sh
node scripts/convert-work-history.mjs --root /absolute/data/root
node scripts/convert-work-history.mjs --root /absolute/data/root --apply
```

首条命令生成完整备份、暂存库与 `receipt.json`，并通过真实 Work 读入口对账，不发布。第二条命令在数据根独占租约内重新快照、核对并发布。统一路径为 `works/sessions.db`，附件为 `works/<work_id>/attachments/`。原 Agent/Case/Workspace v1 数据库不删除；阅读不启动模型，明确发送新消息时继续原分支。Chat 不导入 Work，保留原生类型、主指针和 Agent 存储；Agent 主入口通过 Chat 页面读取与发送。

已有 v5/v6/v7 分区必须由已完成 v8/v9 迁移清单和原始指纹证明已承接，否则阻止发布。未知格式、主指针缺失、Case 关联冲突和内容损坏均不能静默跳过。缺失附件记录于批次回执，并保留原引用。

发布中断会留下 `works-conversion.pending`，正常启动拒绝打开半成品。确认该标记指向的批次后，显式执行 `--resume /absolute/batch/path` 完成发布；不要删除标记来绕过检查。批次内有数据库备份、文件摘要、来源映射和对账结果。


## 修正误导入 Work 的 Chat

早期转换批次若将 Chat 复制为 Work，可在退出 Desktop 与 City 宿主后执行：

```sh
node scripts/restore-native-chats.mjs --root /absolute/data/root
node scripts/restore-native-chats.mjs --root /absolute/data/root --apply
```

第一条命令备份 Work 库并在独立副本核对；第二条命令再次备份和核对后，以事务移除已确认与原生 Chat 完全一致的 Work 副本。原生 Chat 数据、主指针和附件不改写；来源审计及多余附件副本保留。存在新增消息、内容差异、执行或协作事实时拒绝删除。备份和回执保存在相邻的 `.downcity-migration/restore-chat-*` 中。
