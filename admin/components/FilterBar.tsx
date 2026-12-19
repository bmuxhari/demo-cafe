/* The row of dropdowns above a list: dates, filters and "Sort", the same on every admin page. "Clear" shows once anything
   is different from how the page opens, and puts it all back, the search box too. */
import { createContext, useContext, type ReactNode } from "react";
import { ArrowUpDown, X } from "lucide-react";
import { AdminButton } from "./AdminButton";
import { PillSelect } from "./PillSelect";
import styles from "./FilterBar.module.css";

/* Empties the search box at the top of the page (App.tsx provides it) */
export const ClearSearchContext = createContext<() => void>(() => {});

export function FilterBar({ children, note, isChanged, searchText, onClear }: {
  children: ReactNode;
  note?: ReactNode;     // what the list shows now, e.g. "Today, 16 Dec 2026 · 42 orders"
  isChanged: boolean;   // a filter, the dates or the sorting is different from how the page opens
  searchText: string;
  onClear: () => void;  // puts the filters, dates and sorting back; the search box is emptied here
}) {
  const clearSearch = useContext(ClearSearchContext);
  return (
    <div className={styles["filter-bar"]}>
      {children}
      {(isChanged || searchText.trim() !== "") && (
        <AdminButton variant="secondary" isSmall Icon={X} className={styles["filter-bar-clear"]} title="Clear the search, filters and sorting" onClick={() => { onClear(); clearSearch(); }}>Clear</AdminButton>
      )}
      {note && <p className={styles["filter-bar-note"]} role="status">{note}</p>}
    </div>
  );
}

/* The "Sort" dropdown. The first option is how the list opens. */
export function SortSelect<Value extends string>({ value, options, onChange, label = "Sort by" }: {
  value: Value; options: { value: Value; label: string }[]; onChange: (value: Value) => void;
  label?: string; // read out by screen readers
}) {
  return (
    <span className={styles["sort-select"]} title={label}>
      <ArrowUpDown aria-hidden="true" strokeWidth={1.8} />
      <PillSelect label={label} value={value} options={options} onChange={onChange} />
    </span>
  );
}

export const NAME_SORTS = [{ value: "name-az" as const, label: "Name A–Z" }, { value: "name-za" as const, label: "Name Z–A" }];
/* A to Z whatever the capitals, and "Item 2" before "Item 10" */
export const compareNames = (a: string, b: string) => a.trim().localeCompare(b.trim(), "en-IN", { sensitivity: "base", numeric: true });
