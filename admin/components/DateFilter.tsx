/* The "Dates" dropdown: today, yesterday, the last 7 days, one date, or From / To on the calendar, and any longer stretch
   a page also offers. Used by Live orders, Payments, Refunds & complaints, Customers and Reports.
   useDateFilter keeps the choice, DateSelect is the dropdown, DateCalendar the calendar under it when one is needed. */
import { useState } from "react";
import { CalendarDays } from "lucide-react";
import { formInputClass } from "./AdminModal";
import { PillSelect } from "./PillSelect";
import { DateRangePicker, dateFromText, dateText, shortDay, type DateRange } from "./DateRangePicker";
import { DAY, startOfDay } from "../sample-data/sampleCafeHistory";
import styles from "./DateRangePicker.module.css";

export type DateChoice =
  | "all" | "today" | "yesterday" | "last-7-days" | "last-30-days"
  | "this-week" | "this-month" | "last-month" | "this-year" | "one-date" | "between";
const DATE_LABELS: Record<DateChoice, string> = {
  all: "All dates", today: "Today", yesterday: "Yesterday", "last-7-days": "Last 7 days", "last-30-days": "Last 30 days",
  "this-week": "This week", "this-month": "This month", "last-month": "Last month", "this-year": "This year",
  "one-date": "One date…", between: "Between dates…",
};
const FIRST_DATE = "2020-01-01"; // before the café's first order

/* from (included) up to "to" (not included), as times. key tells one choice from another. */
export type ChosenDates = { key: string; from: number; to: number; label: string };
export const isInDates = (time: number | null, range: ChosenDates) => time !== null && time >= range.from && time < range.to;

export function datesFor(choice: DateChoice, dates: DateRange, now = Date.now()): ChosenDates {
  const today = startOfDay(now), tomorrow = today + DAY, day = new Date(today);
  const year = day.getFullYear(), month = day.getMonth(), date = day.getDate();
  const named = (from: number, to: number, label: string) => ({ key: `${choice}:${from}:${to}`, from, to, label });
  const monthName = (time: number) => new Date(time).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  const lastDays = (days: number) => { const from = new Date(year, month, date - (days - 1)).getTime(); return named(from, tomorrow, `${shortDay(from)} to today`); };
  switch (choice) {
    case "all": return named(0, Infinity, "All dates");
    case "yesterday": return named(today - DAY, today, `Yesterday, ${shortDay(today - DAY)}`);
    case "last-7-days": return lastDays(7);
    case "last-30-days": return lastDays(30);
    case "this-week": { const monday = new Date(year, month, date - ((day.getDay() + 6) % 7)).getTime(); return named(monday, tomorrow, `This week (from ${shortDay(monday)})`); }
    case "this-month": { const first = new Date(year, month, 1).getTime(); return named(first, tomorrow, `${monthName(first)}, up to today`); }
    case "last-month": { const first = new Date(year, month - 1, 1).getTime(); return named(first, new Date(year, month, 1).getTime(), monthName(first)); }
    case "this-year": return named(new Date(year, 0, 1).getTime(), tomorrow, String(year));
    case "one-date": { const picked = dateFromText(dates.to); return named(picked, dateFromText(dates.to, 1), shortDay(picked)); }
    case "between": {
      const from = dateFromText(dates.from), to = dateFromText(dates.to, 1);
      return named(from, to, dates.from === dates.to ? shortDay(from) : `${shortDay(from)} to ${shortDay(to - DAY)}`);
    }
    default: return named(today, tomorrow, `Today, ${shortDay(today)}`);
  }
}

export type DateFilter = {
  choice: DateChoice; onChoose: (choice: DateChoice) => void;
  dates: DateRange; onDates: (dates: DateRange) => void; // picked on the calendar; one date is the same day twice
  range: ChosenDates; isChanged: boolean; reset: () => void;
};
export function useDateFilter(opensOn: DateChoice): DateFilter {
  const [choice, onChoose] = useState<DateChoice>(opensOn);
  const [dates, onDates] = useState<DateRange>(() => ({ from: dateText(Date.now()), to: dateText(Date.now()) }));
  return { choice, onChoose, dates, onDates, range: datesFor(choice, dates), isChanged: choice !== opensOn, reset: () => onChoose(opensOn) };
}

export function DateSelect({ filter, choices, label = "Dates" }: { filter: DateFilter; choices: DateChoice[]; label?: string }) {
  return <PillSelect label={label} value={filter.choice} onChange={filter.onChoose} options={choices.map((value) => ({ value, label: DATE_LABELS[value] }))} />;
}

/* Nothing, until "One date…" or "Between dates…" is chosen */
export function DateCalendar({ filter, label }: { filter: DateFilter; label: string }) {
  const { choice, dates, onDates } = filter;
  if (choice === "one-date") return <OneDatePicker value={dates.to} onPick={(day) => onDates({ from: day, to: day })} label={label} />;
  if (choice === "between") return <DateRangePicker key={`${dates.from}:${dates.to}`} label={`${label} between dates`} value={dates} onApply={onDates} />;
  return null;
}

/* Shows the day as soon as it's a real one: typing the year goes through 0002, 0020… first */
function OneDatePicker({ value, onPick, label }: { value: string; onPick: (day: string) => void; label: string }) {
  const [day, setDay] = useState(value);
  const today = dateText(Date.now());
  const isRight = (text: string) => text >= FIRST_DATE && text <= today;
  return (
    <div className={styles["date-range"]} role="group" aria-label={`${label} on one date`}>
      <CalendarDays aria-hidden="true" strokeWidth={1.8} className={styles["date-range-icon"]} />
      <label className={styles["date-range-field"]}>
        <span>Date</span>
        <input type="date" className={formInputClass} value={day} min={FIRST_DATE} max={today} onChange={(event) => { setDay(event.target.value); if (isRight(event.target.value)) onPick(event.target.value); }} />
      </label>
      {!isRight(day) && <p className={styles["date-range-problem"]} role="alert">{day > today ? "Pick today or an earlier date." : "Pick a date."}</p>}
    </div>
  );
}
