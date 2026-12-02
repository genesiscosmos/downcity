/** more的独立React入口；不导入registry。 */
import { create_icon } from "../create_icon";
import { more_definition } from "../../definitions/more";
import type { IconProps } from "../../types/react";
export const MoreIcon = create_icon<IconProps>(more_definition);
