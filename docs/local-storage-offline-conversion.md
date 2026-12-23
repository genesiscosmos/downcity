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

Workspace、Group、设置、访问授权、扩展登记和所有旧表原样保留。Agent 文件、附件和独立数据库不在本次转换中改动。配置格式转换不改变会话的类型、归属或内容。

成功后重新打开 Desktop。如果需要恢复，先退出所有使用该根目录的宿主，并完整保留当前数据库和对应 WAL 等文件，再用备份恢复；不要在应用仍运行时覆盖数据库，也不要将旧 WAL 留给恢复的备份库。备份恢复的是旧格式，需要旧版程序或后续显式转换才能使用。


## 会话数据范围

当前 Work 使用 Agent 的 Main / Child 会话。会话正文与工具记录保存在对应 Agent 的 Session 存储中。本文的配置库转换不搬迁正文，不创建共享 Work 数据库，也不执行独立历史导入脚本。

需要处理另一个数据格式时，先在隔离副本核对具体来源与当前读取能力，再制定单独的数据方案，不以配置标记转换代替会话迁移。


## 修正误导入 Work 的 Chat

早期转换批次若将 Chat 复制为 Work，可在退出 Desktop 与 City 宿主后执行：

```sh
node scripts/restore-native-chats.mjs --root /absolute/data/root
node scripts/restore-native-chats.mjs --root /absolute/data/root --apply
```

第一条命令备份 Work 库并在独立副本核对；第二条命令再次备份和核对后，以事务移除已确认与原生 Chat 完全一致的 Work 副本。原生 Chat 数据、主指针和附件不改写；来源审计及多余附件副本保留。存在新增消息、内容差异、执行或协作事实时拒绝删除。备份和回执保存在相邻的 `.downcity-migration/restore-chat-*` 中。

## City Blocks 离线副本

本地 City 的数据根若存在 `powers/`，宿主会拒绝启动。此工具只适用于已经完成共享数据布局迁移、Agent Session 数据库为 v18、使用内置能力的本地根。先停掉所有访问该目录的 Desktop、City 和其他写入进程。保留独立备份，并预留一份完整数据副本的空间。

在已安装依赖的 `public/` 目录运行，第二个路径必须是尚不存在的同级目录：

```sh
node scripts/migrate-blocks.mjs --offline /path/to/city /path/to/city-blocks
```

工具在源根取得独占租约，复制业务数据，跳过运行目录 `runtimes/`。副本使用 `blocks/` 和 `block.toml`，转换本地 Hook 调用目标、通知来源与目标、Session 请求元数据和视图身份。它不会改写用户正文、第三方源码或工具结果。原根业务文件保留，工具不会自动切换数据根或启动进程。

第三方源码、安装快照、生成项目版本、混合目录及不匹配的数据库须单独检查。失败副本可能包含私有数据，带 `block-conversion.pending` 标记时不可使用；处理原因后从原根向另一个新目录重试。不要删除标记强行启动。切换前检查副本的配置、历史会话、通知和指向原根的绝对路径或链接。回退时停写并使用原根，副本中新产生的写入不会自动合并。

### Desktop 内升级 Powers 数据

Desktop 检测到旧版 `powers/` 后会询问是否升级。先退出其他使用同一数据根的进程，预留足以复制 `powers/`、`agents/`、`city/` 和 `city.db` 的空间。选择退出不会转换数据。确认后，Desktop 在独占租约下创建同级目录 `<数据根>.before-blocks-随机后缀`，在其中的 `staging/` 完成转换和数据库检查。若有两份通知文件，只有旧文件中的记录全部早于共享收件箱时，才将旧文件另存为 `blocks/notification/notifications.legacy.json`，时间重叠时停止升级。

成功后，备份目录直接保存被替换的 `powers/`、`agents/`、`city.db` 和原有 SQLite 附属文件。配置库、工作区和 Downtown 保持原位。切换失败时程序会尝试恢复原件。若进程意外中断且数据根仍存在 `block-conversion.pending`，请停止所有写入，按该文件指向的备份目录核对原件与暂存文件，勿直接删除标记或启动旧版。升级后请使用支持 Blocks 的版本。
