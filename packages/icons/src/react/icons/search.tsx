/** search 的独立 React 入口。 */
import { search_definition } from "../../definitions/search";
import { create_icon } from "../create_icon";
import type { IconProps } from "../../types/react";
export const SearchIcon = create_icon<IconProps>(search_definition);
