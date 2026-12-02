/**
 * Native pagination links consume SDK current, hover, disabled and focus roles.
 * aria-disabled links cannot navigate or invoke click callbacks; enabled links retain native behavior.
 */
import { createElement as create_element, type ComponentProps } from "react";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { cn } from "../lib/utils";

function pagination({ className: class_name, ...props }: ComponentProps<"nav">) {
  return <nav aria-label="pagination" className={cn("dc-pagination", class_name)} {...props} />;
}

function pagination_content({ className: class_name, ...props }: ComponentProps<"ul">) {
  return <ul className={cn("dc-pagination-content", class_name)} {...props} />;
}

function pagination_item({ className: class_name, ...props }: ComponentProps<"li">) {
  return <li className={cn("dc-pagination-item", class_name)} {...props} />;
}

function pagination_link({
  className: class_name,
  isActive: is_active = false,
  href,
  tabIndex: tab_index,
  onClick: on_click,
  ...props
}: ComponentProps<"a"> & {
  /** Marks this link as the current page and supplies aria-current="page". */
  isActive?: boolean;
}) {
  const is_disabled = props["aria-disabled"] === true || props["aria-disabled"] === "true";
  return (
    <a
      data-slot="pagination-link"
      aria-current={is_active ? "page" : undefined}
      className={cn("dc-pagination-link", class_name)}
      {...props}
      href={is_disabled ? undefined : href}
      role={is_disabled ? (props.role ?? "link") : props.role}
      tabIndex={is_disabled ? -1 : tab_index}
      onClick={(event) => {
        if (is_disabled) {
          event.preventDefault();
          return;
        }
        on_click?.(event);
      }}
    />
  );
}

function pagination_previous(props: ComponentProps<typeof pagination_link>) {
  return create_element(pagination_link, { "aria-label": "Previous page", ...props }, <ChevronLeftIcon className="dc-pagination-icon" />);
}

function pagination_next(props: ComponentProps<typeof pagination_link>) {
  return create_element(pagination_link, { "aria-label": "Next page", ...props }, <ChevronRightIcon className="dc-pagination-icon" />);
}

function pagination_ellipsis({ className: class_name, ...props }: ComponentProps<"span">) {
  return <span data-slot="pagination-ellipsis" aria-hidden="true" className={cn("dc-pagination-ellipsis", class_name)} {...props}>…</span>;
}

export { pagination as Pagination, pagination_content as PaginationContent, pagination_ellipsis as PaginationEllipsis, pagination_item as PaginationItem, pagination_link as PaginationLink, pagination_next as PaginationNext, pagination_previous as PaginationPrevious };
