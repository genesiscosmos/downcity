/** task-check 的独立 React 入口。 */
import { task_check_definition } from "../../definitions/task-check";
import { create_icon } from "../create_icon";
import type { IconProps } from "../../types/react";
export const TaskCheckIcon = create_icon<IconProps>(task_check_definition);
