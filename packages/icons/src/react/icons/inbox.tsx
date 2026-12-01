/** inbox 的独立 React 入口。 */
import { inbox_definition } from "../../definitions/inbox";
import { create_icon } from "../create_icon";
import type { IconProps } from "../../types/react";
export const InboxIcon = create_icon<IconProps>(inbox_definition);
