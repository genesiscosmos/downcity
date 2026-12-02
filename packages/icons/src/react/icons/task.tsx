/** 任务的独立React入口，不引入其他图标。 */
import { task_definition } from "../../definitions/task";
import { create_icon } from "../create_icon";
import type { IconProps } from "../../types/react";
export const TaskIcon = create_icon<IconProps>(task_definition);
