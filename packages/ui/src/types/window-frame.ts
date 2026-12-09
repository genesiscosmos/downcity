/** Public contract for a border-only desktop frame; the application owns its existing header. */
import type { HTMLAttributes, ReactNode } from "react";

/** A themed frame around arbitrary application or document content, without a titlebar. */
export interface WindowFrameProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  "title"
> {
  /** Window content; the host owns its viewport dimensions, scrolling and interactions. */
  children: ReactNode;
}
