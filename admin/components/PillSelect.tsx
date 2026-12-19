/* A dropdown that looks like the filter pills, e.g. "All categories" or "Last 7 days". */
import styles from "./PillSelect.module.css";

type PillSelectProps<Value extends string> = {
  label: string; // read out by screen readers
  value: Value;
  options: { value: Value; label: string }[];
  onChange: (value: Value) => void;
};

export function PillSelect<Value extends string>({ label, value, options, onChange }: PillSelectProps<Value>) {
  return (
    <label className={styles["pill-select-label"]}>
      <span className="admin-visually-hidden">{label}</span>
      <select className={styles["pill-select"]} value={value} onChange={(event) => onChange(event.target.value as Value)}>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
  );
}
