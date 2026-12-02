/** 会话的独立React入口，不引入其他图标。 */
import { session_definition } from "../../definitions/session";
import { create_icon } from "../create_icon";
import type { IconProps } from "../../types/react";
export const SessionIcon = create_icon<IconProps>(session_definition);
