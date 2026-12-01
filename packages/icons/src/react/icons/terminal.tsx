/** terminal 的独立 React 入口。 */
import { terminal_definition } from "../../definitions/terminal";
import { create_icon } from "../create_icon";
import type { IconProps } from "../../types/react";
export const TerminalIcon = create_icon<IconProps>(terminal_definition);
