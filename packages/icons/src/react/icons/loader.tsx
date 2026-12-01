/** loader 的独立 React 入口。 */
import { loader_definition } from "../../definitions/loader";
import { create_icon } from "../create_icon";
import type { LoaderIconProps } from "../../types/react";
export const LoaderIcon = create_icon<LoaderIconProps>(loader_definition);
