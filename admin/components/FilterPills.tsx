/* A row of round filter buttons with counts, e.g. "Active 7 · New 3 · Preparing 2". */
import styles from "./FilterPills.module.css";

type FilterPillOption<Key extends string> = { key: Key; label: string; count?: number };

type FilterPillsProps<Key extends string> = {
  options: FilterPillOption<Key>[];
  activeKey: Key;
  onChange: (key: Key) => void;
  groupLabel: string; // read out by screen readers, e.g. "Show orders"
};

export function FilterPills<Key extends string>({ options, activeKey, onChange, groupLabel }: FilterPillsProps<Key>) {
  return (
    <div className={styles["filter-pill-row"]} role="group" aria-label={groupLabel}>
      {options.map(({ key, label, count }) => (
        <button
          key={key}
          type="button"
          className={`${styles["filter-pill"]} ${key === activeKey ? styles["filter-pill-active"] : ""}`}
          aria-pressed={key === activeKey}
          onClick={() => onChange(key)}
        >
          {label}
          {count !== undefined && <span className={styles["filter-pill-count"]}>{count}</span>}
        </button>
      ))}
    </div>
  );
}
