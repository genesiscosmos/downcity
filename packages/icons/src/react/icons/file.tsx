/** file 的独立 React 入口。 */
import { file_definition } from "../../definitions/file";
import { create_icon } from "../create_icon";
import type { IconProps } from "../../types/react";
export const FileIcon = create_icon<IconProps>(file_definition);
