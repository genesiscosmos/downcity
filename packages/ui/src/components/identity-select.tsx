/** Identity selector: shared icon/title/description content for its trigger and menu choices. */
import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "./button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "./dropdown-menu";
import { cn } from "../lib/utils";

/** A stable identity offered by the selector. */
export interface IdentitySelectOption {
  /** Stable unique selection key. */
  value: string;
  /** Primary visible identity name. */
  label: string;
  /** Short explanation of this identity's responsibility. */
  description?: string;
  /** Host-supplied icon or avatar in the shared leading slot. */
  icon?: ReactNode;
  /** Whether this identity is unavailable for selection. */
  disabled?: boolean;
}

/** Controlled identity selection; the host owns navigation and persistence. */
export interface IdentitySelectProps {
  /** Selected identity key. */
  value: string;
  /** Ordered identities with unique stable keys. */
  options: readonly IdentitySelectOption[];
  /** Called when the user selects a different identity. */
  on_value_change(value: string): void;
  /** Localized accessible name for the trigger and choice group. */
  aria_label: string;
  /** Host layout class; internal geometry and interaction styling remain shared. */
  class_name?: string;
}

/** Same hierarchy in the current identity and the choices below it. */
function identity_content({ option }: { /** Identity presented by this row. */ option: IdentitySelectOption }) {
  return <span className="dc-identity-content">
    {option.icon ? <span className="dc-identity-icon" aria-hidden="true">{option.icon}</span> : null}
    <span className="dc-identity-copy"><strong>{option.label}</strong>{option.description ? <span>{option.description}</span> : null}</span>
  </span>;
}
const IdentityContent = identity_content;

/** 56px trigger, two-line choices, trailing check and anchor-width popup. */
export function IdentitySelect({ value, options, on_value_change, aria_label, class_name }: IdentitySelectProps) {
  const selected_option = options.find(option => option.value === value) ?? { value, label: aria_label };
  // Keep the page scroll geometry stable while this anchored list is open.
  return <DropdownMenu modal={false}>
    <DropdownMenuTrigger aria-label={aria_label} className={cn("dc-identity-trigger", class_name)} render={<Button variant="ghost" size="action" />}>
      <IdentityContent option={selected_option} /><ChevronDown aria-hidden="true" />
    </DropdownMenuTrigger>
    <DropdownMenuContent className="dc-identity-menu dc-floating-instant" scroll_class_name="dc-identity-menu-scroll" side="bottom" sideOffset={6} align="start">
      <DropdownMenuRadioGroup value={value} aria-label={aria_label} onValueChange={next_value => { if (next_value !== value) on_value_change(next_value); }}>
        {options.map(option => <DropdownMenuRadioItem key={option.value} value={option.value} disabled={option.disabled} className="dc-identity-option"><IdentityContent option={option} /></DropdownMenuRadioItem>)}
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu>;
}
