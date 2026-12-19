/* A list as a table on tablet and desktop. On a phone each row becomes a small card,
   with the column name written before each value, so nothing scrolls sideways.
   The same look on every page: the main column (the row's name) sits on the left; every other column is centred,
   its name over the middle of its values. */
import type { ReactNode } from "react";
import styles from "./DataTable.module.css";

export type DataTableColumn<Row> = {
  key: string;
  header: string;
  render: (row: Row) => ReactNode;
  isMainColumn?: boolean; // left-aligned; shown as the card title on a phone
  isHiddenOnSmallTablet?: boolean; // left out from 721 to 900 px wide, where the table is tight
  canWrap?: boolean; // long text: goes on to a second line instead of pushing the table wider (the heading too)
};

type DataTableProps<Row> = {
  caption: string; // read out by screen readers
  columns: DataTableColumn<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string;
  emptyMessage: string;
  isRowHighlighted?: (row: Row) => boolean;
};

// the main column on the left; the rest centred (a column without a name is the row's ⋯ menu, on the right)
const alignClass = (column: { isMainColumn?: boolean; header: string }) =>
  column.isMainColumn || !column.header ? "" : styles["data-table-cell-center"];

export function DataTable<Row>({ caption, columns, rows, rowKey, emptyMessage, isRowHighlighted }: DataTableProps<Row>) {
  if (rows.length === 0) return <p className={styles["data-table-empty-message"]}>{emptyMessage}</p>;
  return (
    <div className={styles["data-table-scroll-area"]}>
      <table className={styles["data-table"]}>
        <caption className="admin-visually-hidden">{caption}</caption>
        <thead>
          <tr>
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={`${alignClass(column)} ${column.isHiddenOnSmallTablet ? styles["data-table-cell-small-tablet-hidden"] : ""} ${column.canWrap ? styles["data-table-cell-wrap"] : ""}`}
              >
                {column.header || <span className="admin-visually-hidden">Actions</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)} className={isRowHighlighted?.(row) ? styles["data-table-row-highlighted"] : ""}>
              {columns.map((column) => (
                <td
                  key={column.key}
                  data-label={column.header}
                  className={[
                    alignClass(column),
                    column.isMainColumn ? styles["data-table-main-cell"] : "",
                    column.header ? "" : styles["data-table-actions-cell"],
                    column.isHiddenOnSmallTablet ? styles["data-table-cell-small-tablet-hidden"] : "",
                    column.canWrap ? styles["data-table-cell-wrap"] : "",
                  ].join(" ")}
                >
                  {column.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
