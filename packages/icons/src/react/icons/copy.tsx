/** copy 的独立 React 入口。 */
import { copy_definition } from "../../definitions/copy";
import { create_icon } from "../create_icon";
import type { IconProps } from "../../types/react";
export const CopyIcon = create_icon<IconProps>(copy_definition);
