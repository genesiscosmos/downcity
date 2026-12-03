"use client";
/** Downcity Accordion keeps Base UI state, refs and measured panel-height transitions. */
import { Accordion as Primitive } from "@base-ui/react/accordion";
import { ChevronDownIcon } from "lucide-react";
import { cn } from "../lib/utils";
function Accordion({ className, ...props }: Primitive.Root.Props) {
  return <Primitive.Root data-surface="card" data-slot="accordion" className={(control_state) => cn("dc-accordion", typeof className === "function" ? className(control_state) : className)} {...props} />;
}

function AccordionItem({ className, ...props }: Primitive.Item.Props) {
  return <Primitive.Item data-slot="accordion-item" className={(control_state) => cn("dc-accordion-item", typeof className === "function" ? className(control_state) : className)} {...props} />;
}

function AccordionTrigger({ className, children, ...props }: Primitive.Trigger.Props) {
  return (
    <Primitive.Header>
      <Primitive.Trigger data-slot="accordion-trigger" className={(control_state) => cn("dc-accordion-trigger", typeof className === "function" ? className(control_state) : className)} {...props}>
        {children}
        <ChevronDownIcon className="dc-accordion-chevron" />
      </Primitive.Trigger>
    </Primitive.Header>
  );
}

function AccordionContent({ className, children, ...props }: Primitive.Panel.Props) {
  return (
    <Primitive.Panel data-slot="accordion-content" className={(control_state) => cn("dc-accordion-content", typeof className === "function" ? className(control_state) : className)} {...props}>
      <div className="dc-accordion-content-inner">{children}</div>
    </Primitive.Panel>
  );
}
export { Accordion, AccordionContent, AccordionItem, AccordionTrigger };
