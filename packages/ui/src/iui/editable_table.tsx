/** Keyed, text-only cells. The guest owns row order and data; the DOM owns unacknowledged input. */
import { memo, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { DataTable, Input } from '@downcity/ui';
import type { IUISession } from './session';
import type { ViewNode } from './types';

type Row = {
  /** Immutable identity used for React keys and guest edit callbacks. */
  id: string;
  /** One bounded string per declared column, including blank cells. */
  cells: string[];
};

type EditorProps = {
  /** The owning document serializes cell edits with other actions. */
  session: IUISession;
  /** All edits pause during external submission. */
  disabled: boolean;
};

type CellProps = EditorProps & {
  /** The event destination in the current IUI tree. */
  table_id: string;
  /** Identity survives row insertion, deletion and sorting. */
  row_id: string;
  /** Zero-based position in the header array. */
  column: number;
  /** Visible column name and current row number for assistive technologies. */
  label: string;
  /** Last validated text emitted by the guest. */
  value: string;
};

const Cell = memo(function Cell({ session, disabled, table_id, row_id, column, label, value }: CellProps) {
  const field = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  // Only cells with outstanding edits rerender when the queue drains. A guest can normalize or reject input.
  const [pending, set_pending] = useState<string>();
  const read_busy = () => pending !== undefined && session.read().busy;
  const busy = useSyncExternalStore(session.subscribe, read_busy, read_busy);
  useLayoutEffect(() => {
    if (busy || composing.current) return;
    if (pending !== undefined) set_pending(undefined);
    if (field.current && field.current.value !== value) field.current.value = value;
  }, [value, busy, pending]);
  function commit(text: string) {
    if (composing.current || text === (pending ?? value)) return;
    set_pending(text);
    session.change(table_id, { id: row_id, column, value: text });
  }
  return <Input ref={field} aria-label={label} disabled={disabled} maxLength={2048} defaultValue={value}
    style={{ minWidth: '7rem', width: '100%' }}
    onCompositionStart={() => { composing.current = true; }}
    onCompositionEnd={event => { composing.current = false; commit(event.currentTarget.value); }}
    onChange={event => commit(event.currentTarget.value)} />;
});

export function IUIEditableTable({ node, disabled, session }: EditorProps & {
  /** Validated table with unique row IDs and fixed-width text rows. */
  node: ViewNode;
}) {
  const rows = node.props.rows as Row[];
  const headers = node.props.columns as string[];
  const label = String(node.props.label);
  const positions = new Map(rows.map((row, index) => [row.id, index + 1]));
  return <div role="group" aria-label={label} style={{ minWidth: 0, maxWidth: '100%' }}>
    <DataTable<Row> data={rows} getRowId={row => row.id} empty="—"
      columns={headers.map((header, column) => ({
        id: String(column), header,
        cell: row => <Cell session={session} table_id={node.id} row_id={row.id} column={column}
          label={`${header} · ${positions.get(row.id)}`} value={row.cells[column]} disabled={disabled} />,
      }))} />
  </div>;
}
