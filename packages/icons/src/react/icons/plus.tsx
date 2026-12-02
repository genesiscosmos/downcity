/** plus的独立React入口；不导入registry。 */
import { create_icon } from "../create_icon";
import { plus_definition } from "../../definitions/plus";
import type { IconProps } from "../../types/react";
export const PlusIcon = create_icon<IconProps>(plus_definition);
