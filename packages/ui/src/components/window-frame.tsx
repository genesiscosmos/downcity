/** Desktop presentation primitives: an undecorated frame and traffic lights placed by the host in its existing header. */
import { cn } from "../lib/utils";
import type { WindowFrameProps } from "../types/window-frame";

export { window_frame as WindowFrame, window_controls as WindowControls };

/** Only the border, corners and shadow surround content; no extra header or content inset is introduced. */
function window_frame({
  children,
  className: class_name,
  ...props
}: WindowFrameProps) {
  return (
    <div
      data-slot="window-frame"
      className={cn("dc-window-frame", class_name)}
      {...props}
    >
      <div data-slot="window-frame-content" className="dc-window-frame-content">
        {children}
      </div>
    </div>
  );
}

/** Decorative macOS controls fit the application's own header and never introduce actions or focus stops. */
function window_controls() {
  return (
    <span
      data-slot="window-controls"
      className="dc-window-controls"
      aria-hidden="true"
    >
      <span />
      <span />
      <span />
    </span>
  );
}
