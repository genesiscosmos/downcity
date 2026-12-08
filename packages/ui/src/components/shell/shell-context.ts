/** Shell-local presentation policy; contains no navigation or application state. */
import { createContext } from "react";

/** Inherited header policy. */
export interface ShellHeaderPolicy {
  /** Electron drag regions are explicitly enabled by the application. */
  window_drag: boolean;
  /** Compensating safe area on the main header's left side. */
  left_reserve?: string;
  /** Compensating safe area on the main header's right side. */
  right_reserve?: string;
}
export const shell_header_context = createContext<ShellHeaderPolicy>({ window_drag: false });
