/** web的独立React入口；不导入registry。 */
import { create_icon } from "../create_icon";
import { web_definition } from "../../definitions/web";
import type { IconProps } from "../../types/react";
export const WebIcon = create_icon<IconProps>(web_definition);
