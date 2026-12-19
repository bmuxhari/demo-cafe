/* "Download reports" (admin > Reports, top right): pick the sales to download — one date or between dates on the calendar,
   or a whole month and year — see how many orders that is, then download them as a CSV (the same columns as before).
   It reads those dates on its own, so the page's charts and date filter stay as they are. */
import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { AdminModal, FormField, formInputClass } from "../components/AdminModal";
import { AdminButton } from "../components/AdminButton";
import { FilterPills } from "../components/FilterPills";
import { DateCalendar, useDateFilter } from "../components/DateFilter";
import { dateText } from "../components/DateRangePicker";
import { DAY, rupees } from "../sample-data/sampleCafeHistory";
import { problemMessage } from "../supabase/adminSupabaseRequests";
import { readReports, type ReportOrder } from "./useReportsData";
import styles from "./ReportsPage.module.css";

type DownloadMode = "one-date" | "between" | "month";
const MONTH_NAMES = Array.from({ length: 12 }, (_, month) => new Date(2026, month, 1).toLocaleDateString("en-IN", { month: "long" }));
const YEARS_BACK = 2; // this year and the two before it

/* what the file holds, from (included) up to "to" (not included), and its name */
type Chosen = { key: string; from: number; to: number; label: string; fileLabel: string };

export function DownloadReportModal({ withPhones, onDownload, onClose }: {
  withPhones: boolean;
  onDownload: (orders: ReportOrder[], fileLabel: string, showsPhones: boolean) => void;
  onClose: () => void;
}) {
  const now = new Date();
  const [mode, setMode] = useState<DownloadMode>("one-date");
  const calendar = useDateFilter("one-date"); // the calendar for one date / between dates
  const [month, setMonth] = useState(now.getMonth());
  const [year, setYear] = useState(now.getFullYear());
  const [read, setRead] = useState<{ key: string; orders: ReportOrder[]; showsPhones: boolean } | { key: string; problem: string } | null>(null);

  const chooseMode = (next: DownloadMode) => { setMode(next); if (next !== "month") calendar.onChoose(next); };
  const isFutureMonth = (y: number, m: number) => y > now.getFullYear() || (y === now.getFullYear() && m > now.getMonth());
  const chooseYear = (y: number) => { setYear(y); if (isFutureMonth(y, month)) setMonth(now.getMonth()); };

  const chosen: Chosen = mode === "month"
    ? {
        key: `month:${year}-${month}`, from: new Date(year, month, 1).getTime(), to: new Date(year, month + 1, 1).getTime(),
        label: `${MONTH_NAMES[month]} ${year}`, fileLabel: `month-${year}-${String(month + 1).padStart(2, "0")}`,
      }
    : {
        ...calendar.range,
        fileLabel: mode === "one-date" ? `day-${dateText(calendar.range.from)}` : `${dateText(calendar.range.from)}-to-${dateText(calendar.range.to - DAY)}`,
      };

  // count what the choice holds; a slower answer for an older choice is thrown away
  useEffect(() => {
    let isCurrent = true;
    readReports(withPhones, { key: chosen.key, from: chosen.from, to: chosen.to })
      .then((data) => { if (isCurrent) setRead({ key: chosen.key, orders: data.orders.filter((order) => order.placedAt >= chosen.from && order.placedAt < chosen.to), showsPhones: data.showsPhones }); })
      .catch((problem) => { if (isCurrent) setRead({ key: chosen.key, problem: problemMessage(problem) }); });
    return () => { isCurrent = false; };
  }, [chosen.key, chosen.from, chosen.to, withPhones]);

  const isReady = read?.key === chosen.key && "orders" in read;
  const orders = isReady ? read.orders : [];
  const sales = orders.filter((order) => !order.isCancelled).reduce((sum, order) => sum + order.total, 0);
  const cancelled = orders.filter((order) => order.isCancelled).length;

  return (
    <AdminModal
      title="Download reports"
      subtitle="Pick the dates. The file lists every order on them (a CSV that opens in Excel)."
      onClose={onClose}
      footer={
        <>
          <AdminButton variant="secondary" onClick={onClose}>Cancel</AdminButton>
          <AdminButton Icon={Download} disabled={!isReady || orders.length === 0} onClick={() => { if (isReady) onDownload(orders, chosen.fileLabel, read.showsPhones); }}>
            Download
          </AdminButton>
        </>
      }
    >
      <div className={styles["download-report"]}>
        <FilterPills
          groupLabel="Download"
          activeKey={mode}
          onChange={chooseMode}
          options={[{ key: "one-date", label: "One date" }, { key: "between", label: "Between dates" }, { key: "month", label: "A month" }]}
        />

        {mode === "month" ? (
          <div className={styles["download-report-month"]}>
            <FormField label="Month" htmlFor="download-report-month">
              <select id="download-report-month" className={formInputClass} value={month} onChange={(event) => setMonth(Number(event.target.value))}>
                {MONTH_NAMES.map((name, index) => <option key={name} value={index} disabled={isFutureMonth(year, index)}>{name}</option>)}
              </select>
            </FormField>
            <FormField label="Year" htmlFor="download-report-year">
              <select id="download-report-year" className={formInputClass} value={year} onChange={(event) => chooseYear(Number(event.target.value))}>
                {Array.from({ length: YEARS_BACK + 1 }, (_, back) => now.getFullYear() - back).map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </FormField>
          </div>
        ) : (
          <DateCalendar filter={calendar} label="Download" />
        )}

        <p className={styles["download-report-summary"]} role="status">
          <b>{chosen.label}</b>
          <span>
            {read?.key === chosen.key && "problem" in read ? `We couldn't count the orders. ${read.problem}`
              : !isReady ? "Counting orders…"
              : orders.length === 0 ? "No orders on these dates."
              : `${orders.length} ${orders.length === 1 ? "order" : "orders"} · ${rupees(sales)} sales${cancelled ? ` · ${cancelled} cancelled (listed, not counted)` : ""}`}
          </span>
        </p>
      </div>
    </AdminModal>
  );
}
