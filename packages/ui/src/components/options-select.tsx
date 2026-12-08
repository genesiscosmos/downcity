/** Options-array facade over SDK Select; form state, keyboard navigation and portals stay shared. */
import type { OptionsSelectProps } from "../types/options-select";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "./select";

function options_select({
  value, options, on_value_change, className: class_name, align = "start", control_size = "default",
  "aria-label": aria_label, "aria-labelledby": aria_labelled_by,
  "aria-describedby": aria_described_by, "aria-invalid": aria_invalid, ...props
}: OptionsSelectProps) {
  return (
    <Select items={options} value={value} onValueChange={(next_value) => next_value !== null && on_value_change(next_value)} {...props}>
      <SelectTrigger
        aria-label={aria_label}
        aria-labelledby={aria_labelled_by}
        aria-describedby={aria_described_by}
        aria-invalid={aria_invalid}
        size={control_size}
        className={class_name}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent align={align} positioner_class_name="z-[9999]">
        <SelectGroup>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value} disabled={option.disabled}>
              {option.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

export { options_select as OptionsSelect };
