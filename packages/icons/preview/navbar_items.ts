/** Navbar样例清单：顺序核对Desktop get_navbar_modes；不把示例当作真实Power目录。 */
import { MessageIcon, WorkspaceIcon, InboxIcon, TaskIcon, SkillIcon, MessengerIcon, MemoryIcon, WebIcon, MailIcon, SettingsIcon, MoreIcon, PlusIcon } from "@downcity/icons/react";
import { message_definition } from "@downcity/icons/definitions/message";
import { workspace_definition } from "@downcity/icons/definitions/workspace";
import { inbox_definition } from "@downcity/icons/definitions/inbox";
import { task_definition } from "@downcity/icons/definitions/task";
import { skill_definition } from "@downcity/icons/definitions/skill";
import { messenger_definition } from "@downcity/icons/definitions/messenger";
import { memory_definition } from "@downcity/icons/definitions/memory";
import { web_definition } from "@downcity/icons/definitions/web";
import { mail_definition } from "@downcity/icons/definitions/mail";
import { settings_definition } from "@downcity/icons/definitions/settings";
import { more_definition } from "@downcity/icons/definitions/more";
import { plus_definition } from "@downcity/icons/definitions/plus";
export const navbar_items = [
  { mode: "chat", label: "对话", Component: MessageIcon, definition: message_definition },
  { mode: "workspace", label: "工作空间", Component: WorkspaceIcon, definition: workspace_definition },
  { mode: "power:notification", label: "通知", Component: InboxIcon, definition: inbox_definition },
  { mode: "power:task", label: "任务", Component: TaskIcon, definition: task_definition },
  { mode: "power:skill", label: "技能", Component: SkillIcon, definition: skill_definition },
  { mode: "power:messenger", label: "通讯", Component: MessengerIcon, definition: messenger_definition },
  { mode: "power:memory", label: "记忆", Component: MemoryIcon, definition: memory_definition },
  { mode: "power:web", label: "浏览器", Component: WebIcon, definition: web_definition },
  { mode: "power:email", label: "邮件", Component: MailIcon, definition: mail_definition },
];
export const navbar_actions = [
  { mode: "me", label: "设置", Component: SettingsIcon, definition: settings_definition },
  { mode: "more", label: "更多", Component: MoreIcon, definition: more_definition },
  { mode: "create_power", label: "新增", Component: PlusIcon, definition: plus_definition },
];
export const navbar_all = [...navbar_items, ...navbar_actions];
