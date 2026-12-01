/** folder 的独立 React 入口。 */
import { folder_definition } from "../../definitions/folder";
import { create_icon } from "../create_icon";
import type { FolderIconProps } from "../../types/react";
export const FolderIcon = create_icon<FolderIconProps>(folder_definition);
