/** memory的独立React入口；不导入registry。 */
import { create_icon } from "../create_icon";
import { memory_definition } from "../../definitions/memory";
import type { IconProps } from "../../types/react";
export const MemoryIcon = create_icon<IconProps>(memory_definition);
