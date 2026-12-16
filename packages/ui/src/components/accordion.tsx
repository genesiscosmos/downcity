"use client";
/** Downcity Accordion keeps Base UI state, refs and measured panel-height transitions. */
import { use_surface } from "./surface-provider";
import { Accordion as Primitive } from "@base-ui/react/accordion";
import type { ReactNode } from "react";
import { ChevronRightIcon } from "lucide-react";
import { cn } from "../lib/utils";

/** 三种外观共用同一组展开状态、可访问性与测高逻辑。 */
export interface AccordionProps extends Primitive.Root.Props {
  /** 仅提供给折叠条目，外壳使用宿主对象色。 */
  "data-surface"?: string | null;
  /** 默认共用圆角表面；plain 仅保留条目分隔线；separated 为各项单独绘制表面。 */
  variant?: "default" | "plain" | "separated";
}

/** 标题按钮的附加内容仅用于展示，交互控件放入 AccordionContent。 */
export interface AccordionTriggerProps extends Primitive.Trigger.Props {
  /** 标题起始位置的装饰图标。 */
  leading?: ReactNode;
  /** 标题下方的辅助说明。 */
  description?: ReactNode;
  /** 箭头前的状态、摘要或计数。 */
  trailing?: ReactNode;
}

function Accordion({ className, variant = "default", children, "data-surface": surface, ...props }: AccordionProps) {
  return (
    <Primitive.Root data-slot="accordion" data-variant={variant}
      className={(state) => cn("dc-accordion", typeof className === "function" ? className(state) : className)}
      {...props}>
      <div className="dc-surface-content" data-surface={use_surface("Accordion", surface)}>{children}</div>
    </Primitive.Root>
  );
}

function AccordionItem({ className, ...props }: Primitive.Item.Props) {
  return <Primitive.Item data-slot="accordion-item" className={(control_state) => cn("dc-accordion-item", typeof className === "function" ? className(control_state) : className)} {...props} />;
}

function AccordionTrigger({ className, children, leading, description, trailing, ...props }: AccordionTriggerProps) {
  return (
    <Primitive.Header className="dc-accordion-header">
      <Primitive.Trigger data-slot="accordion-trigger"
        className={(state) => cn("dc-accordion-trigger", typeof className === "function" ? className(state) : className)}
        {...props}>
        {leading != null && <span aria-hidden="true" className="dc-accordion-leading">{leading}</span>}
        <span className="dc-accordion-heading">
          <span>{children}</span>
          {description != null && <span className="dc-accordion-description">{description}</span>}
        </span>
        {trailing != null && <span className="dc-accordion-trailing">{trailing}</span>}
        <ChevronRightIcon aria-hidden="true" className="dc-accordion-chevron" />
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
