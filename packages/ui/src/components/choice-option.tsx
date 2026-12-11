"use client";

/** The common row names one control and keeps independent actions outside its hit area. */
import { useId, type AriaAttributes, type ReactNode } from "react";

import type { ChoiceContent, ChoiceDensity, ChoiceType } from "../types/choice-option";
import { ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "./item";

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
        {icon ? <ItemMedia aria-hidden="true">{icon}</ItemMedia> : null}
        <ItemContent>
          <ItemTitle id={label_id}>{label}</ItemTitle>
          {description_id ? <ItemDescription id={description_id}>{description}</ItemDescription> : null}
        </ItemContent>
        <label htmlFor={control_id} className="dc-choice-option-hit" aria-hidden="true" />
      </div>
      {action != null ? <ItemActions className="dc-choice-option-action">{action}</ItemActions> : null}
    </div>
  );
}
