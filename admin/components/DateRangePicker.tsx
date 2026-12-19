/* From / To on the calendar, then Show. Both days are included, so one day is the same date in both boxes.
   Up to two years at a time, and not after today. Pages use it through DateFilter.tsx. */
import { useState } from "react";
import { CalendarDays } from "lucide-react";
import { AdminButton } from "./AdminButton";
import { formInputClass } from "./AdminModal";
import { DAY } from "../sample-data/sampleCafeHistory";
import styles from "./DateRangePicker.module.css";

export type DateRange = { from: string; to: string }; // "YYYY-MM-DD", both days included
export const MAX_RANGE_DAYS = 731; // up to two years at a time

/* dates as the calendar box uses them, in the café's own time */
export const dateText = (time: number) => new Date(time).toLocaleDateString("en-CA");
export const dateFromText = (text: string, addDays = 0) => { const [y, m, d] = text.split("-").map(Number); return new Date(y, m - 1, d + addDays).getTime(); };
export const shortDay = (time: number) => new Date(time).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

/* the problem with these dates, or "" when they're fine */
export function dateRangeProblem({ from, to }: DateRange, today = dateText(Date.now())) {
  if (!from || !to) return "Pick both dates.";
  if (from > to) return "The From date needs to be before the To date.";
  if (to > today) return "The To date can't be after today.";
  if (Math.round((dateFromText(to, 1) - dateFromText(from)) / DAY) > MAX_RANGE_DAYS) return "Please pick up to two years at a time.";
  return "";
}

export function DateRangePicker({ value, onApply, label = "Choose dates" }: { value: DateRange; onApply: (dates: DateRange) => void; label?: string }) {
  const [from, setFrom] = useState(value.from);
  const [to, setTo] = useState(value.to);
  const today = dateText(Date.now());
  const problem = dateRangeProblem({ from, to }, today);
  return (
    <form
      className={styles["date-range"]}
      onSubmit={(event) => { event.preventDefault(); if (!problem) onApply({ from, to }); }}
      aria-label={label}
    >
      <CalendarDays aria-hidden="true" strokeWidth={1.8} className={styles["date-range-icon"]} />
      <label className={styles["date-range-field"]}>
        <span>From</span>
        <input type="date" className={formInputClass} value={from} max={today} onChange={(event) => setFrom(event.target.value)} />
      </label>
      <label className={styles["date-range-field"]}>
        <span>To</span>
        <input type="date" className={formInputClass} value={to} min={from || undefined} max={today} onChange={(event) => setTo(event.target.value)} />
      </label>
      <AdminButton type="submit" variant="secondary" disabled={Boolean(problem) || (from === value.from && to === value.to)}>Show</AdminButton>
      {problem && <p className={styles["date-range-problem"]} role="alert">{problem}</p>}
    </form>
  );
}
