/**
 * Controlled DataTable retains row identity, rendering and click callbacks with keyboard activation.
 * Header, empty-state and interactive-row painting share SDK data-display roles.
 */
import { cn } from "../lib/utils";
import type { DowncityDataTableProps } from "../types/components";

function data_table<Row>({
  data,
  columns,
  getRowId: get_row_id,
  empty = "No data available.",
  onRowClick: on_row_click,
  className: class_name,
}: DowncityDataTableProps<Row>) {
  return (
    <div className="dc-table-container">
      <div className="dc-table-scroll">
        <table data-slot="data-table" className={cn("dc-table", class_name)}>
          <thead className="dc-table-header">
            <tr>
              {columns.map((column) => (
                <th key={column.id} className={cn("dc-table-head dc-data-table-head", column.align === "right" ? "text-right" : column.align === "center" ? "text-center" : "text-left", column.className)}>
                  {column.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="dc-table-body">
            {data.length === 0 ? (
              <tr><td colSpan={columns.length} className="dc-data-table-empty">{empty}</td></tr>
            ) : data.map((row, index) => (
              <tr
                key={get_row_id(row, index)}
                onClick={() => on_row_click?.(row)}
                tabIndex={on_row_click ? 0 : undefined}
                onKeyDown={(event) => {
                  // Nested cell controls keep their own keyboard activation.
                  if (!on_row_click || event.target !== event.currentTarget) return;
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    if (!event.repeat) on_row_click(row);
                  }
                }}
                data-interactive={on_row_click ? "true" : undefined}
                className="dc-table-row dc-data-table-row"
              >
                {columns.map((column) => (
                  <td key={column.id} className={cn("dc-table-cell dc-data-table-cell", column.align === "right" ? "text-right" : column.align === "center" ? "text-center" : "text-left", column.className)}>
                    {column.cell(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export { data_table as DataTable };
