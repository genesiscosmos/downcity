/**
 * Downcity 官方 City Block 注册集合。
 *
 * 每个官方 Block 直接提供一个唯一实例；City 持有实例生命周期，Desktop 使用同一
 * Block 实例在 start 阶段直接装配 Page/Config action。
 */

import { MediaBlock, type MediaChannel } from "../media/MediaBlock.js";
import { create_task_analyzer } from "../task/application/TaskAnalyzer.js";
import { fileURLToPath } from "node:url";
import type { CityHost as City } from "@downcity/city";
import { create_background_model_host } from "./BackgroundModelHost.js";
import { builtin_block, type CityBlockRegistration } from "@downcity/city/block";
import blocks_package from "../../package.json" with { type: "json" };
import { MessengerBlock } from "@/messenger.js";
import { MemoryBlock, type MemoryChangeHandler } from "@/memory.js";
import { SkillsBlock } from "@/skills.js";
import { McpBlock } from "@/mcp.js";
import { TaskBlock, type TaskAnalyzer, type TaskNotificationChannel } from "@/task.js";
import { WebBlock } from "@/web.js";
import { GitHubBlock } from "@/github.js";
import { EmailBlock } from "@/email.js";
import { UIBlock } from "@/ui/Block.js";
import { memory_task_signal } from "@/memory/application/MemoryTaskFacts.js";

/** 官方 Block definition 与 @downcity/city/block 的统一注册协议一致。 */
export type BuiltinBlockDefinition = CityBlockRegistration;

/** 官方 Block 注册由 CityBlockRegistration 直接表达。 */
export type BuiltinBlockRegistration = CityBlockRegistration;

/** 创建 Downcity 官方 Block 注册集合。 */
export function create_builtin_block_registrations(input: {
  /** 宿主在构造注册集合时提供；仅授权下面实际注册的渠道对象。 */
  grant_channel?(block: CityBlockRegistration["block"]): void;
  /** 平台数据根目录；Agent 私有记忆位于其 `agents/<agent_id>/memory` 下。 */
  platform_root_path: string;
  /** 运行宿主的真实 City；目录展示可省略，Desktop/CLI 执行装配必须提供。 */
  get_city?: () => City;
  /** 宿主提供的可选任务分析端口。 */
  analyze_task?: TaskAnalyzer;
  /** 仅本机 City 可派发媒体命令。 */
  media_channel?: MediaChannel;
  /** 宿主可选注入的 Task 通知展示渠道。 */
  task_notification_channel?: TaskNotificationChannel;
  /** Memory 内容实际提交后的业务回调，包含知识记录和 Profile。 */
  on_memory_changed?: MemoryChangeHandler;
  /** Task 定义或执行状态变化的应用回调，覆盖后台提交。 */
  on_task_changed?: () => void | Promise<void>;
}): BuiltinBlockRegistration[] {
  // Task 持有可靠事实，Memory 低频重放；组合根只接线，不承载做梦业务。
  const model_host = input.get_city ? create_background_model_host(input.get_city) : undefined;
  const task_block = new TaskBlock({ model_host: model_host?.task, analyze_task: input.analyze_task ?? create_task_analyzer(), on_changed: input.on_task_changed, notification_channel: input.task_notification_channel });
  const messenger = new MessengerBlock();
  input.grant_channel?.(messenger);
  const registrations: BuiltinBlockRegistration[] = [
    {
      readme: builtin_readme_path("ui"),
      has_config: false,
      has_mainview: false,
      block: new UIBlock(),
    },
    {
      readme: builtin_readme_path("skills"),
      has_config: false,
      has_mainview: true,
      block: new SkillsBlock(),
    },
    {
      readme: builtin_readme_path("mcp"),
      has_config: true,
      has_mainview: true,
      block: new McpBlock(),
    },
    {
      readme: builtin_readme_path("task"),
      has_config: false,
      has_mainview: false,
      block: task_block,
    },
    {
      readme: builtin_readme_path("messenger"),
      has_config: false,
      has_mainview: true,
      block: messenger,
    },
    {
      readme: builtin_readme_path("memory"),
      has_config: false,
      has_mainview: true,
      block: new MemoryBlock({ platform_root_path: input.platform_root_path, on_changed: input.on_memory_changed,
        resolve_model_binding: model_host?.memory,
        dreaming: { read_signals: async () => (await task_block.read_facts()).map(memory_task_signal) },
      }),
    },
    {
      readme: builtin_readme_path("web"),
      has_config: false,
      has_mainview: true,
      block: new WebBlock(),
    },
    {
      readme: builtin_readme_path("github"),
      has_config: false,
      has_mainview: false,
      block: new GitHubBlock(),
    },
    {
      readme: builtin_readme_path("email"),
      has_config: false,
      has_mainview: true,
      block: new EmailBlock(),
    },
  ];
  if (input.media_channel) registrations.push({
    readme: builtin_readme_path("media"), has_config: false, has_mainview: false,
    block: new MediaBlock(input.media_channel),
  });
  for (const { block } of registrations) builtin_block(block, blocks_package.version);
  return registrations;
}

/** 返回随 package 发布的官方 Block Markdown 用户文档绝对路径。 */
function builtin_readme_path(block_id: string): string {
  return fileURLToPath(new URL(`../../readmes/${block_id}.readme.md`, import.meta.url));
}
