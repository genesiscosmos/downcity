/** close 的独立 React 入口。 */
import { close_definition } from "../../definitions/close";
import { create_icon } from "../create_icon";
import type { IconProps } from "../../types/react";
export const CloseIcon = create_icon<IconProps>(close_definition);
