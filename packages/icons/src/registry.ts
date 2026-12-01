/** 独立白名单入口；普通组件不导入 registry，也不进行网络加载。 */
import { folder_definition } from "./definitions/folder";
import { file_definition } from "./definitions/file";
import { inbox_definition } from "./definitions/inbox";
import { message_definition } from "./definitions/message";
import { task_check_definition } from "./definitions/task-check";
import { terminal_definition } from "./definitions/terminal";
import { search_definition } from "./definitions/search";
import { copy_definition } from "./definitions/copy";
import { check_definition } from "./definitions/check";
import { chevron_down_definition } from "./definitions/chevron-down";
import { close_definition } from "./definitions/close";
import { loader_definition } from "./definitions/loader";
import type { IconDefinition } from "./types/definition";
export const icon_definitions: readonly IconDefinition[] = [folder_definition, file_definition, inbox_definition, message_definition, task_check_definition, terminal_definition, search_definition, copy_definition, check_definition, chevron_down_definition, close_definition, loader_definition];
/** 未知名称明确回退 message；不解析旧库名字或模块路径。 */
export function resolve_icon(name: string): IconDefinition { return icon_definitions.find((item) => item.id === name) ?? message_definition; }
