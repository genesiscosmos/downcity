/** message 的独立 React 入口。 */
import { message_definition } from "../../definitions/message";
import { create_icon } from "../create_icon";
import type { IconProps } from "../../types/react";
export const MessageIcon = create_icon<IconProps>(message_definition);
