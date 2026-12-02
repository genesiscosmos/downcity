/** messenger的独立React入口；不导入registry。 */
import { create_icon } from "../create_icon";
import { messenger_definition } from "../../definitions/messenger";
import type { IconProps } from "../../types/react";
export const MessengerIcon = create_icon<IconProps>(messenger_definition);
