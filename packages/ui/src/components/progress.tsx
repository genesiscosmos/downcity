/**
 * Progress skins preserve Base UI value calculation, indicator width and ARIA labeling.
 * Caller render/refs/events and state-based className functions pass through unchanged.
 */
"use client";

import { Progress as Primitive } from "@base-ui/react/progress";
import { cn } from "../lib/utils";

const progress = Primitive.Root;

function progress_track({ className: class_name, ...props }: Primitive.Track.Props) {
  return <Primitive.Track data-slot="progress-track" className={(control_state) => cn("dc-progress-track", typeof class_name === "function" ? class_name(control_state) : class_name)} {...props} />;
}

function progress_indicator({ className: class_name, ...props }: Primitive.Indicator.Props) {
  return <Primitive.Indicator data-slot="progress-indicator" className={(control_state) => cn("dc-progress-indicator", typeof class_name === "function" ? class_name(control_state) : class_name)} {...props} />;
}

function progress_label({ className: class_name, ...props }: Primitive.Label.Props) {
  return <Primitive.Label data-slot="progress-label" className={(control_state) => cn("dc-progress-label", typeof class_name === "function" ? class_name(control_state) : class_name)} {...props} />;
}

function progress_value({ className: class_name, ...props }: Primitive.Value.Props) {
  return <Primitive.Value data-slot="progress-value" className={(control_state) => cn("dc-progress-value", typeof class_name === "function" ? class_name(control_state) : class_name)} {...props} />;
}

export { progress as Progress, progress_indicator as ProgressIndicator, progress_label as ProgressLabel, progress_track as ProgressTrack, progress_value as ProgressValue };
