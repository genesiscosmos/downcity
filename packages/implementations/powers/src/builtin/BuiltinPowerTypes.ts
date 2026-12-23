/**
 * Downcity 官方 City Power 注册集合。
 *
 * 每个官方 Power 直接提供一个唯一实例；City 持有实例生命周期，Desktop 使用同一
 * Power 实例在 start 阶段直接装配 Page/Config action。
 */

import { fileURLToPath } from "node:url";
import type { CityHost as City } from "@downcity/city";
import { create_background_model_host } from "./BackgroundModelHost.js";
import { builtin_power, type CityPowerRegistration } from "@downcity/city/power";
import powers_package from "../../package.json" with { type: "json" };
import { MessengerPower } from "@/messenger.js";
import { MemoryPower, type MemoryChangeHandler } from "@/memory.js";
import { SkillsPower } from "@/skills.js";
import { McpPower } from "@/mcp.js";
import { TaskPower, type TaskAnalyzer, type TaskNotificationChannel } from "@/task.js";
import { WebPower } from "@/web.js";
import { GitHubPower } from "@/github.js";
import { EmailPower } from "@/email.js";
import { UIPower } from "@/ui/Power.js";
import { NotificationPower } from "@/notification.js";
import { memory_task_signal } from "@/memory/application/MemoryTaskFacts.js";

/** 官方 Power definition 与 @downcity/city/power 的统一注册协议一致。 */
export type BuiltinPowerDefinition = CityPowerRegistration;

/** 官方 Power 注册由 CityPowerRegistration 直接表达。 */
export type BuiltinPowerRegistration = CityPowerRegistration;

/** 创建 Downcity 官方 Power 注册集合。 */
export function create_builtin_power_registrations(input: {
  /** 平台数据根目录；Agent 私有记忆位于其 `agents/<agent_id>/memory` 下。 */
  platform_root_path: string;
  /** 运行宿主的真实 City；目录展示可省略，Desktop/CLI 执行装配必须提供。 */
  get_city?: () => City;
  /** 宿主提供的可选任务分析端口。 */
  analyze_task?: TaskAnalyzer;
  /** 宿主可选注入的 Task 通知展示渠道。 */
  task_notification_channel?: TaskNotificationChannel;
  /** Memory 内容实际提交后的业务回调，包含知识记录和 Profile。 */
  on_memory_changed?: MemoryChangeHandler;
  /** Task 定义或执行状态变化的应用回调，覆盖后台提交。 */
  on_task_changed?: () => void | Promise<void>;
  /** Inbox更新或原交互变化后，宿主刷新展示与角标。 */
  on_notification_changed?: () => void | Promise<void>;
}): BuiltinPowerRegistration[] {
  // Task 持有可靠事实，Memory 低频重放；组合根只接线，不承载做梦业务。
  const model_host = input.get_city ? create_background_model_host(input.get_city) : undefined;
  const task_power = new TaskPower({ model_host: model_host?.task, analyze_task: input.analyze_task, on_changed: input.on_task_changed, notification_channel: input.task_notification_channel });
  const registrations: BuiltinPowerRegistration[] = [
    {
      readme: builtin_readme_path("notification"),
      has_config: false,
      has_mainview: true,
      power: new NotificationPower({ on_changed: input.on_notification_changed }),
    },
    {
      readme: builtin_readme_path("ui"),
      has_config: false,
      has_mainview: false,
      power: new UIPower(),
    },
    {
      readme: builtin_readme_path("skills"),
      has_config: false,
      has_mainview: true,
      power: new SkillsPower(),
    },
    {
      readme: builtin_readme_path("mcp"),
      has_config: true,
      has_mainview: true,
      power: new McpPower(),
    },
    {
      readme: builtin_readme_path("task"),
      has_config: false,
      has_mainview: false,
      power: task_power,
    },
    {
      readme: builtin_readme_path("messenger"),
      has_config: false,
      has_mainview: true,
      power: new MessengerPower(),
    },
    {
      readme: builtin_readme_path("memory"),
      has_config: false,
      has_mainview: true,
      power: new MemoryPower({ platform_root_path: input.platform_root_path, on_changed: input.on_memory_changed,
        resolve_model_binding: model_host?.memory,
        dreaming: { read_signals: async () => (await task_power.read_facts()).map(memory_task_signal) },
      }),
    },
    {
      readme: builtin_readme_path("web"),
      has_config: false,
      has_mainview: true,
      power: new WebPower(),
    },
    {
      readme: builtin_readme_path("github"),
      has_config: false,
      has_mainview: false,
      power: new GitHubPower(),
    },
    {
      readme: builtin_readme_path("email"),
      has_config: false,
      has_mainview: true,
      power: new EmailPower(),
    },
  ];
  for (const { power } of registrations) builtin_power(power, powers_package.version);
  return registrations;
}

/** 返回随 package 发布的官方 Power Markdown 用户文档绝对路径。 */
function builtin_readme_path(power_id: string): string {
  return fileURLToPath(new URL(`../../readmes/${power_id}.readme.md`, import.meta.url));
}
