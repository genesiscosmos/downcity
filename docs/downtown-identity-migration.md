# Downtown 身份命名迁移

本文说明 `scripts/migrate-downtown-identity.mjs` 的 PostgreSQL 运维用法。命令从 public 源码仓库根目录执行。工具默认只读检查；它不创建备份、不设置维护模式、不初始化数据库，也不部署或切换 Worker。

## 支持范围

工具只处理指定 schema 中的以下固定映射，以及这些表上受支持的 `federation_` 前缀索引与约束名称：

| 来源 | 目标 |
| --- | --- |
| `federation_auth_keys` | `downtown_auth_keys` |
| `federation_administrators` | `downtown_administrators` |
| `federation_admin_sessions` | `downtown_admin_sessions` |
| `federation_user_sessions` | `downtown_user_sessions` |
| `federation_user_token_revocations` | `downtown_user_token_revocations` |
| `env.DOWNCITY_FEDERATION_ID` | `env.DOWNCITY_DOWNTOWN_ID` |
| `env.DOWNCITY_FEDERATION_BASE_URL`（存在时） | `env.DOWNCITY_DOWNTOWN_BASE_URL` |

迁移重命名现有对象和 env 键，保留原身份值、签名密钥、管理员密码摘要、会话、撤销记录，以及所迁移 env 行的值和时间字段。工具不生成身份或认证密钥，不修改 `BETTER_AUTH_SECRET`、数据库准备标记及 Accounts、组织、Credits、支付等业务数据；它的受限校验也不替代这些业务数据的独立验收。

要求 PostgreSQL 15 或以上，支持与当前官方声明一致的表结构，以及下述可补齐声明唯一索引的源表。每张认证表及 `env` 的读取上限为 100,000 行或 32 MiB，超限停止。源表和目标表同时存在，即使一侧为空，也拒绝自动合并或覆盖；源键和目标键同时存在时，不能生成迁移 plan。缺表、部分改名、身份冲突、未知 `DOWNCITY_FEDERATION_` 键（下述两个保留键除外）、认证不变量异常或不支持的 catalog 特性都会阻止自动迁移。启用 RLS 的表仅在以下条件全部成立时受支持：`force_rls = false`、policies 为空、`row_security_active = false`，且当前连接角色明确具有 `rolsuper = true` 或 `rolbypassrls = true`。仅凭表所有者身份绕过 RLS 不受支持。工具保留原 RLS 设置、owner 及表和列 ACL，并在迁移后逐项比对。FORCE RLS、任何 policy、缺少上述显式绕过权限，以及表触发器、未通过下述精确定义审核的启用数据库级 DDL 事件触发器、外键、视图依赖、publication、分区等复杂结构均阻止迁移，需单独审查。不要删除冲突对象来绕过检查，也不要用数据库初始化或手工修改准备标记来代替迁移。

`env` 中的 `DOWNCITY_FEDERATION_ADMIN_SECRET_KEY` 和 `DOWNCITY_FEDERATION_TOKEN_SIGNING_KEY` 是明确允许保留的键。当前运行时不再读取它们；迁移保留原键和原值，不改名、不删除，并通过完整 env 表的 HMAC 摘要保护。除固定迁移映射及这两个保留键外，其他未知 `DOWNCITY_FEDERATION_` 前缀键仍阻止迁移。

源表 `federation_administrators.admin_id` 或 `federation_admin_sessions.token_hash` 缺少声明的唯一约束/索引时，只有完整可见数据中的重复组数 `unique_duplicate_groups = "0"` 且目标索引名未被占用，plan 才会增加对应唯一索引操作：`downtown_administrators_admin_id` 或 `downtown_admin_sessions_token_hash`。索引在表改名后创建，不改认证记录；受限回滚会删除本次新增索引并恢复前置状态。仅目标表存在时缺少这些声明仍会阻断检查；其他缺失约束、重复值或名称冲突也不会自动修复。

## DDL 事件触发器审核

启用的数据库级 DDL 事件触发器默认阻止迁移。运维人员须单独读取并理解实际触发器函数及其调用的函数，审核本次重命名、创建/删除索引和迁移 receipt 表时的副作用，包括 schema 变更通知、GraphQL 计数维护，以及 `ensure_rls` 对新建 receipt 表启用 RLS 的行为。审核按实际定义进行，不能仅凭函数名或托管数据库品牌信任；工具不关闭触发器。

将已审核清单私有保存为 JSON 数组，每项包含 `name`、`event`、`enabled`、`tags`、`owner`、`function_schema`、`function_name`、`definition_sha256`。除 `tags` 为 PostgreSQL `evttags::text` 的原始文本或 `null` 外，其余字段均为字符串；`definition_sha256` 是数据库实际 `pg_get_functiondef` 返回文本的 UTF-8 SHA-256，不能用手写函数文本或函数名摘要代替。

在 `inspect` 和 `plan` 命令中按需加入 `--event-trigger-review /secure/identity-artifacts/event-trigger-review.json`。工具比对清单与实际启用 hook 的各字段和定义摘要；未提供审核清单时仍阻断启用 hook。plan 将审核清单纳入签名，`apply`、`verify` 和 `rollback` 使用 plan 内清单重新读取数据库并校验，无需另传审核文件。hook 新增、审核项缺失或定义及元数据变化都会停止后续操作，需重新审核；不要手改已签名 plan。

## 运维前置条件

1. 准备可独立连接 PostgreSQL 的管理通道，以及安装了 `@downcity/database-postgresql` 的本地 Worker 项目。`--project` 用于解析该项目已安装的数据库依赖，不会自动加载它的 `.env`。
2. 由运维人员完成数据库和认证配置、密钥及相关资源的可恢复备份，并在隔离 PostgreSQL 恢复演练。保存非秘密备份编号、对应代码版本和恢复步骤。PGlite 的隔离验证不能替代生产备份克隆上的迁移与恢复验收。
3. 生产写操作前，停止新旧 Worker 的所有写入、队列消费者和定时处理，确认实际运行版本已经进入维护状态。仅设置本机环境变量不足以停止线上写入。
4. 在受控环境私下提供数据库连接变量；示例使用已加载的 `DOWNCITY_DATABASE_URL`。不要把 URL 写进命令参数、plan、备份编号、日志或仓库。

`--backup-reference` 和 `--maintenance-confirmed` 是运维人员的确认；工具不会执行备份、检查备份可恢复性或停止线上服务。生产迁移、部署、流量切换和恢复写入应分别获得批准。

## 创建独立签名密钥

先创建仓库外的私有目录，并使用与 plan、备份分开的存储位置：

```bash
node scripts/migrate-downtown-identity.mjs init-key \
  --key-file /secure/identity-keys/migration.key
```

`init-key` 独占创建一个 32 字节、权限 `0600` 的文件，不打印密钥。所有数据库命令必须使用同一文件；文件须属于当前用户，不能是符号链接，也不能向组或其他用户开放。丢失或更换密钥后不能验证原 plan 和 receipt，应纳入受控保管。

## 检查与生成 plan

```bash
node scripts/migrate-downtown-identity.mjs inspect \
  --project /path/to/my-worker \
  --key-file /secure/identity-keys/migration.key \
  --url-env DOWNCITY_DATABASE_URL \
  --schema public \
  --output /secure/identity-artifacts/inspection.json

node scripts/migrate-downtown-identity.mjs plan \
  --project /path/to/my-worker \
  --key-file /secure/identity-keys/migration.key \
  --url-env DOWNCITY_DATABASE_URL \
  --schema public \
  --output /secure/identity-artifacts/plan.json
```

省略命令名等同于 `inspect`。`--url-env` 默认是 `DOWNCITY_DATABASE_URL`，`--schema` 默认是 `public`。`inspect`、`plan`、`verify` 使用只读事务。检查输出包含结构、行数、状态计数、blockers 和带密钥的摘要，不输出私有 JWK、密码摘要、token hash 或连接凭证。检查命令完成并不代表可以迁移，必须审阅 `blockers`；存在 blocker 时不能生成 plan。

`plan` 必须指定 `--output`。输出文件以 `0600` 独占创建，已有文件不会被覆盖；为每次检查或计划使用新路径。plan 包含固定映射操作、前置快照、`before.fingerprint` 和 HMAC 签名，不能手工编辑。摘要绑定源认证记录、受检查结构和完整 env 表，并校验所迁移 env 行的保留字段；密钥保存在单独文件中。即使没有原始凭据，产物仍包含数据库结构与角色等运维信息，应私有保存。

在完成停写后生成最终 plan，审阅对象映射、blockers 和 `before.fingerprint`。从这个确切文件取出指纹，用于下一步确认；不要填入其他环境或其他检查的指纹。

## 应用与验证

只有备份恢复演练和维护窗口均确认后，才执行以下写操作。将占位符替换为已审阅 plan 的 `before.fingerprint` 和真实的非秘密备份编号：

```bash
node scripts/migrate-downtown-identity.mjs apply \
  --project /path/to/my-worker \
  --key-file /secure/identity-keys/migration.key \
  --schema public \
  --plan /secure/identity-artifacts/plan.json \
  --confirm 'apply:<before fingerprint>' \
  --backup-reference verified-backup-id \
  --maintenance-confirmed

node scripts/migrate-downtown-identity.mjs verify \
  --project /path/to/my-worker \
  --key-file /secure/identity-keys/migration.key \
  --schema public \
  --plan /secure/identity-artifacts/plan.json
```

`apply` 校验 plan 签名和固定操作，在专用连接的事务中获取迁移锁与表锁，重新检查数据库。当前指纹与 plan 前置指纹不一致时停止，需重新检查并审阅新 plan。对象重命名、认证记录与所迁移 env 行的保留校验，以及专用 `downcity_identity_migrations` 表中的签名 receipt 写入在同一事务内完成。失败时事务回滚；锁等待和语句执行均有限时。

同一 plan 再次应用时，仅在 receipt 已应用且受保护状态仍与 receipt 一致的情况下返回 `already-applied`。`verify` 也要求与 receipt 的迁移后指纹精确一致；应在恢复业务写入之前执行。任何受保护的认证或 env 数据变化，包括刷新轮换，都会阻止 `verify` 和自动回滚，不能据此跳过调查或强行回滚。

数据库校验之后，仍需在批准的发布流程中检查健康、discovery、JWKS、管理员登录、用户刷新、撤销和过期行为，以及账号、组织、余额、账本与支付事实。工具本身不执行这些客户端与业务验收，`verify` 成功不能替代认证和客户端验收。

## 客户端切换

迁移保留原身份值和签名 key，但运行时 issuer 为 `urn:downcity:downtown:<ID>`。客户端须更新 discovery/issuer 缓存，并通过刷新获取匹配 issuer 的 access JWT；没有可用刷新凭证时重新登录。保留会话记录不保证每个历史客户端都能无感续期，应在隔离恢复环境验证实际客户端行为。

运行时没有身份命名双读路径。数据库改名后，不应让依赖源表的 Worker 继续处理请求。表迁移成功也不表示新版已发布或生产切换已完成。

## 受限回滚

在仍然停写且迁移后受保护状态未变化时，可用原 plan 和同一密钥执行：

```bash
node scripts/migrate-downtown-identity.mjs rollback \
  --project /path/to/my-worker \
  --key-file /secure/identity-keys/migration.key \
  --schema public \
  --plan /secure/identity-artifacts/plan.json \
  --confirm 'rollback:<before fingerprint>' \
  --backup-reference verified-backup-id \
  --maintenance-confirmed
```

回滚确认同样使用原 plan 的 `before.fingerprint`。工具先验证已应用 receipt 和迁移后指纹，再事务性恢复名称和 env 键，核对恢复后的前置指纹并更新 receipt。迁移后发生认证写入、刷新轮换或其他被指纹保护的变化时，自动回滚拒绝执行；此时需要审阅实际变化和恢复方案，不能直接覆盖新数据。

仅回退 Worker 代码不能恢复数据库名称，数据库名称回退也不会恢复客户端已轮换的凭证或 issuer 状态。回滚演练应包含客户端重新登录路径。

## 开发侧隔离验证

使用 Node.js 24 或以上，把固定版本的 PGlite 安装到仓库外的临时目录，不改项目依赖和 lockfile：

```bash
verification_dir="$(mktemp -d)"
npm_config_cache="$verification_dir/npm-cache" npm install \
  --prefix "$verification_dir" --no-save --ignore-scripts @electric-sql/pglite@0.6.1
DOWNCITY_TEST_PGLITE_PATH="$verification_dir/node_modules/@electric-sql/pglite/dist/index.js" \
  node --test scripts/migrate-downtown-identity.test.mjs
```

测试使用进程内 PostgreSQL，不启动服务、不读取 `.env`、不连接生产。当前验证引擎是 PGlite 0.6.1 / PostgreSQL 19.0 WASM；这不是原生 PostgreSQL 15+、生产 pooler 或生产备份恢复演练的通过证明。未提供 PGlite 路径时测试明确失败，不跳过。
