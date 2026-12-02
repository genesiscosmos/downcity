/** Native table primitives retain DOM refs/events and consume SDK header, row and selection skins. */
import type * as React from "react";
import { cn } from "../lib/utils";

function table({ className: class_name, ...props }: React.ComponentProps<"table">) {
  return <div className="dc-table-container"><div className="dc-table-scroll"><table data-slot="table" className={cn("dc-table", class_name)} {...props} /></div></div>;
}

function table_header({ className: class_name, ...props }: React.ComponentProps<"thead">) {
  return <thead data-slot="table-header" className={cn("dc-table-header", class_name)} {...props} />;
}

function table_body({ className: class_name, ...props }: React.ComponentProps<"tbody">) {
  return <tbody data-slot="table-body" className={cn("dc-table-body", class_name)} {...props} />;
}

function table_footer({ className: class_name, ...props }: React.ComponentProps<"tfoot">) {
  return <tfoot data-slot="table-footer" className={cn("dc-table-footer", class_name)} {...props} />;
}

function table_row({ className: class_name, ...props }: React.ComponentProps<"tr">) {
  return <tr data-slot="table-row" className={cn("dc-table-row", class_name)} {...props} />;
}

function table_head({ className: class_name, ...props }: React.ComponentProps<"th">) {
  return <th data-slot="table-head" className={cn("dc-table-head", class_name)} {...props} />;
}

function table_cell({ className: class_name, ...props }: React.ComponentProps<"td">) {
  return <td data-slot="table-cell" className={cn("dc-table-cell", class_name)} {...props} />;
}

function table_caption({ className: class_name, ...props }: React.ComponentProps<"caption">) {
  return <caption data-slot="table-caption" className={cn("dc-table-caption", class_name)} {...props} />;
}

export { table as Table, table_body as TableBody, table_caption as TableCaption, table_cell as TableCell, table_footer as TableFooter, table_head as TableHead, table_header as TableHeader, table_row as TableRow };
