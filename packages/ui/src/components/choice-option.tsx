"use client";

/** The common row names one control and keeps independent actions outside its hit area. */
import { useId, type AriaAttributes, type ReactNode } from "react";

import type { ChoiceContent, ChoiceDensity, ChoiceType } from "../types/choice-option";

/** IDs and accessible name/description for the primitive control. */
export interface ChoiceAssociation extends Pick<AriaAttributes, "aria-labelledby" | "aria-describedby"> {
  /** ID of the primitive's labelable element. */
  id: string;
}

export function choice_option({ type, density = "compact", label, description, icon, action, id, render_control }: ChoiceContent & {
  /** Layout supplied by the group or standalone control. */
  type: ChoiceType;
  /** Spacing for item rows. */
  density?: ChoiceDensity;
  /** Preserve an explicit field ID when a standalone control is composed by a host. */
  id?: string;
  /** Render one radio or checkbox with the row's accessible associations. */
  render_control: (association: ChoiceAssociation) => ReactNode;
}) {
  const generated_id = useId();
  const control_id = id || generated_id;
  const label_id = `${generated_id}-label`;
  const description_id = description ? `${generated_id}-description` : undefined;
  return (
    <div className="dc-choice-option" data-choice-type={type} data-density={density}>
      <div className="dc-choice-option-main">
        {render_control({ id: control_id, "aria-labelledby": label_id, "aria-describedby": description_id })}
        {icon ? <span aria-hidden="true" className="dc-choice-option-icon">{icon}</span> : null}
        <div className="dc-choice-option-content">
          <div id={label_id} className="dc-choice-option-title">{label}</div>
          {description_id ? <p id={description_id} className="dc-choice-option-description">{description}</p> : null}
        </div>
        <label htmlFor={control_id} className="dc-choice-option-hit" aria-hidden="true" />
      </div>
      {action != null ? <div className="dc-choice-option-action">{action}</div> : null}
    </div>
  );
}
