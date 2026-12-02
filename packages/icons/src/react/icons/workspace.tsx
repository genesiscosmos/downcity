/** 工作空间的独立React入口，不引入其他图标。 */
import { workspace_definition } from "../../definitions/workspace";
import { create_icon } from "../create_icon";
import type { IconProps } from "../../types/react";
export const WorkspaceIcon = create_icon<IconProps>(workspace_definition);
