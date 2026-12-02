/** 设置的独立React入口，不引入其他图标。 */
import { settings_definition } from "../../definitions/settings";
import { create_icon } from "../create_icon";
import type { IconProps } from "../../types/react";
export const SettingsIcon = create_icon<IconProps>(settings_definition);
