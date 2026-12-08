# Turn system 上下文交付记录

日期：2026-12-08。

## 当前行为

每个 Turn 首次准备模型输入时，从当前 Agent instruction、完整 User/Agent Profile、Power 配置和 Session 事实组装基础 system。StepInput 以 Turn Context 为弱键持有内存基线，同轮 Step 复用；普通指令修改从下一 Turn 生效。

每步请求前执行 `session.turn_context`。必要更正通过同 Power 的 `checkpoint_block` 完整替换对应块，缺失块按声明位置建立；更正不依赖输入预算超限，也不重复进入低权限参考区。必需 Profile 加载失败仍阻断请求。完整约定过大时仍由现有请求预算检查拒绝，不静默截断。

请求重试保留原始确定输入、工具定义与现有配置/授权校验。重新绑定执行上下文时恢复原 Turn 基线，后续新 Step 再检查必要更正。`session.system()` 预览当前配置和动态摘要，不改变活动 Turn 基线。

## 存储和公开边界

- 移除 `Session.snapshot()`、`Session.syncshot()` 及其公开类型。
- 移除 SessionStorage 的 `has_instruction/read_instruction/write_instruction`。
- 移除当前 schema、配置读写、配置行类型和历史只读投影中的 `system_snapshot`。
- 当前导入导出只投影 `execution_profile`，不携带完整 system 文本。
- Session 恢复保留 canonical 消息、执行状态及 Composer checkpoint；fork 继续沿用当前 Agent 指令读取器，不复制 system 基线。
- 隔离恢复场景已验证：数据库残留旧 `system_snapshot` 列和旧提示词时，恢复后的当前指令正常生效，历史配置读取不暴露该字段。
- 没有执行运行数据迁移、部署、全局 CLI 安装或服务重启。已有数据库中的残留列无需由此次任务删除。严格导入导出工具仍校验来源 schema，不提供历史结构兼容。

Homepage 的适用中英文文档已同步，并移除废弃 API 页面与导航。当前运行时源码不再引用这些快照入口及原始缺失冻结基线错误。

## 已通过验证

| 验证 | 结果 |
| --- | --- |
| patch 构建：agent、powers、type，禁止全局安装 | 通过 |
| 最终源码 no-bump 重构建 | 通过 |
| type、agent、city、powers 类型检查 | 四项通过 |
| 初始化、Turn Context、Executor、后台恢复、Composer、Memory 相关现有测试 | 52/52 |
| Turn 指令边界、当前 Power 预览、残留旧 system 恢复 | 3/3 |
| 当前导入导出及附件/摘要边界测试 | 18/18 |
| Homepage 文档结构检查 | 通过，328 篇文章全部分配，无结构错误 |
| public/private diff 空白检查 | 通过 |

额外直接断言（未添加持久测试文件）：

1. 同轮多次 Step 只采集一次基础 system。
2. Profile v1 → v2 → v3 在后续 Step 完整替换，不保留旧文本或重复块。
3. 重试重新绑定保持原始 system，且不重新调用动态 Hook；续跑 Step 恢复原基线后检查当前更正。
4. 普通 instruction 修改不改变当前 Turn，下一 Turn 使用当前指令；旧请求的配置校验明确拒绝重试。
5. 当前配置预览附带最新 Composer 摘要，并与活动 Turn 基线独立。
6. 当前模型授权 guard 拒绝后，新 Step 无法构建请求。

版本：`@downcity/agent` 1.5.43、`@downcity/powers` 1.5.33、`@downcity/type` 1.5.30；依赖构建未额外 bump。

## 未解决的测试限制

扩大执行全部 Agent 脚本测试及 City Composer/Fork 测试时，得到 210 项中 180 通过、30 失败。另一次完整配置边界文件执行中，四条用例调用当前已不存在的 `session.set()`。本次相关断言已单独执行并通过，但不能声称完整仓库测试通过。

失败包含导出面与身份块旧断言、已移除的 `create_work_origin`、附件清理/schema 用例、委派策略、完成投递清理，以及 Fork 的 Turn mutation 断言和临时目录清理。未为所有失败建立修改前对照，因此不把这 30 项全部归因为既有问题；不在本任务中扩展修复其独立行为。

检查期间工作树存在并发的 CLI、AI channel、Desktop、Homepage 布局和认证等修改。本任务没有提交或覆盖这些修改。

## 重现命令

在 `public` 中：

```sh
pnpm patch:build -- --no-bump --agent --powers --type --no-global-install
pnpm -C packages/type typecheck
pnpm -C packages/agent typecheck
pnpm -C packages/city typecheck
pnpm -C packages/implementations/powers typecheck
node --test packages/agent/scripts/session-initialization.test.mjs packages/agent/scripts/session-turn-context.test.mjs packages/agent/scripts/session-executor-*.test.mjs packages/agent/scripts/session-background-recovery.test.mjs packages/city/test/session-composer.test.mjs packages/implementations/powers/scripts/memory-power.test.mjs
node --test --test-name-pattern='Agent instruction|system previews|restored Sessions ignore' packages/city/test/session-config-turn-boundary.test.mjs
node --test scripts/export-session.test.mjs scripts/import-session.test.mjs
```

在 `private/apps/homepage` 中运行 `pnpm check:docs-structure`。
