/** check 的独立 React 入口。 */
import { check_definition } from "../../definitions/check";
import { create_icon } from "../create_icon";
import type { IconProps } from "../../types/react";
export const CheckIcon = create_icon<IconProps>(check_definition);
