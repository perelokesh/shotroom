import { useRef, type KeyboardEvent, type ReactNode } from 'react';

export interface Column<Row> {
  key: string;
  header: string;
  cell: (row: Row) => ReactNode;
  align?: 'start' | 'end';
}

/**
 * A real table: a caption names it, column heads are <th scope="col">, and each row's first cell is a
 * <th scope="row"> so screen readers say whose row they are in.
 *
 * With `onRowActivate`, the first cell holds a button: Tab reaches each row, Enter or Space opens it,
 * and the up and down arrows move between rows. A click anywhere on the row opens it too.
 */
export function DataTable<Row>({
  caption,
  columns,
  rows,
  rowKey,
  onRowActivate,
  selectedKey,
  rowLabel,
}: {
  /** Names the table for screen readers. Hidden on screen when the page heading already says it. */
  caption: string;
  columns: readonly [Column<Row>, ...Column<Row>[]];
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  onRowActivate?: (row: Row) => void;
  selectedKey?: string | null;
  /** The row button's accessible name, such as "Open Ananya Mehta". Defaults to the cell's text. */
  rowLabel?: (row: Row) => string;
}) {
  const body = useRef<HTMLTableSectionElement>(null);
  const [first, ...rest] = columns;

  function moveFocus(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const buttons = [
      ...(body.current?.querySelectorAll<HTMLButtonElement>('.ui-row-button') ?? []),
    ];
    const at = buttons.indexOf(event.currentTarget);
    const next = buttons[at + (event.key === 'ArrowDown' ? 1 : -1)];
    if (next) {
      event.preventDefault();
      next.focus();
    }
  }

  return (
    <table className="ui-table">
      <caption className="visually-hidden">{caption}</caption>
      <thead>
        <tr>
          {columns.map((column) => (
            <th key={column.key} scope="col" className={column.align === 'end' ? 'end' : undefined}>
              {column.header}
            </th>
          ))}
        </tr>
      </thead>
      <tbody ref={body}>
        {rows.map((row) => {
          const key = rowKey(row);
          const selected = selectedKey === key;
          return (
            <tr
              key={key}
              className={[onRowActivate ? 'ui-row-active' : '', selected ? 'ui-row-selected' : '']
                .filter(Boolean)
                .join(' ')}
              onClick={
                onRowActivate
                  ? (event) => {
                      // A button or link inside the row does its own thing.
                      if ((event.target as HTMLElement).closest('button, a, input, select')) return;
                      onRowActivate(row);
                    }
                  : undefined
              }
            >
              <th scope="row" className={first.align === 'end' ? 'end' : undefined}>
                {onRowActivate ? (
                  <button
                    type="button"
                    className="ui-row-button"
                    aria-current={selected ? 'true' : undefined}
                    aria-label={rowLabel?.(row)}
                    onClick={() => onRowActivate(row)}
                    onKeyDown={moveFocus}
                  >
                    {first.cell(row)}
                  </button>
                ) : (
                  first.cell(row)
                )}
              </th>
              {rest.map((column) => (
                <td key={column.key} className={column.align === 'end' ? 'end' : undefined}>
                  {column.cell(row)}
                </td>
              ))}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
