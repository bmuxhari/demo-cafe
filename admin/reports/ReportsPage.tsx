/* Reports, from Supabase: sales for today, yesterday, the last 7 days, this week, month or year, or any dates picked on the calendar —
   over time, by category, by payment method, the best-selling items and the top customers — with "Download reports": a CSV of
   every order for the accountant, for one date, between dates or a whole month (DownloadReportModal.tsx). Owners and managers also see each customer's phone number.
   Cancelled orders are never counted as sales (the CSV lists them with their reason). Fetched again every minute.
   The search box, category and sorting work on the item and customer lists; the cards and charts always show everything. */
import { useEffect, useState } from "react";
import { rewardText } from "../live-orders/useLiveOrders";
import { Download, IndianRupee, ReceiptText, TicketPercent, Wallet } from "lucide-react";
import { DateCalendar, DateSelect, datesFor, useDateFilter, type DateChoice, type DateFilter } from "../components/DateFilter";
import { dateText, type DateRange } from "../components/DateRangePicker";
import { FilterBar, NAME_SORTS, SortSelect, compareNames } from "../components/FilterBar";
import { PillSelect } from "../components/PillSelect";
import { StatCard, StatCardRow } from "../components/StatCard";
import { SectionCard } from "../components/SectionCard";
import { ColumnChart, RankedBars } from "../components/AdminCharts";
import { DataTable } from "../components/DataTable";
import { AdminButton } from "../components/AdminButton";
import { useAdminToast } from "../components/useAdminToast";
import { PageHeaderActions } from "../layout/PageHeaderActions";
import { DAY, rupees, startOfDay } from "../sample-data/sampleCafeHistory";
import { canSeeCustomers, useStaffMember } from "../supabase/useAdminSession";
import { useSupabaseData } from "../supabase/useSupabaseData";
import { readReports, type ReportOrder, type ReportRange, type ReportsData } from "./useReportsData";
import { paidAmounts, paidByText } from "../payments/usePaymentsData";
import { DownloadReportModal } from "./DownloadReportModal";
import styles from "./ReportsPage.module.css";

const DATE_CHOICES: DateChoice[] = ["today", "yesterday", "last-7-days", "this-week", "this-month", "last-month", "this-year", "one-date", "between"];
type ItemSortKey = "sold" | "sales" | "name-az" | "name-za";
const ITEM_SORTS: { value: ItemSortKey; label: string }[] = [{ value: "sold", label: "Most sold" }, { value: "sales", label: "Highest sales" }, ...NAME_SORTS];
type CustomerSortKey = "spent" | "orders" | "name-az" | "name-za";
const CUSTOMER_SORTS: { value: CustomerSortKey; label: string }[] = [{ value: "spent", label: "Most spent" }, { value: "orders", label: "Most orders" }, ...NAME_SORTS];
const TOP_COUNT = 10; // rows in the item and customer lists, until "Show all"
const REFRESH_EVERY_MS = 60_000;

const hourLabel = (hour: number) => (hour === 12 ? "12 pm" : hour > 12 ? `${hour - 12} pm` : `${hour} am`);
const formatPhone = (phone: string) => (phone ? `+91 ${phone.slice(0, 5)} ${phone.slice(5)}` : "");
/* a category's name from the database; an item since taken off the menu, or a category since removed: "No longer on the menu" */
const reportCategoryLabel = (categoryId: string, names: Record<string, string>) => names[categoryId] ?? "No longer on the menu";

/* What a period choice means: the dates shown (start up to end), and the same stretch just before, to compare.
   "This week" starts on Monday. The current week, month and year are compared with the last one up to the same point. */
export type Period = { key: string; label: string; start: number; end: number; previousStart: number; previousEnd: number; compareLabel: string; fileLabel: string };
export function periodFor(choice: DateChoice, picked: DateRange, now = Date.now()): Period {
  const { from, to, label } = datesFor(choice, picked, now);
  const start = new Date(from), days = Math.round((to - from) / DAY);
  // up to now: compared with the same stretch before it, up to the same point
  const make = (previousStart: number, compareLabel: string, fileLabel: string, shownLabel = label): Period => ({
    key: `${choice}:${from}:${to}`, label: shownLabel, start: from, end: to, previousStart,
    previousEnd: Math.min(previousStart + (Math.min(now, to) - from), from), compareLabel, fileLabel,
  });
  switch (choice) {
    case "this-week": return make(new Date(from).setDate(start.getDate() - 7), "last week by now", `week-from-${dateText(from)}`);
    case "this-month": return make(new Date(start.getFullYear(), start.getMonth() - 1, 1).getTime(), "last month by now", `month-${dateText(from).slice(0, 7)}`);
    case "last-month": return { ...make(new Date(start.getFullYear(), start.getMonth() - 1, 1).getTime(), "the month before", `month-${dateText(from).slice(0, 7)}`), previousEnd: from };
    case "this-year": return make(new Date(start.getFullYear() - 1, 0, 1).getTime(), "last year by now", `year-${start.getFullYear()}`);
    case "last-7-days": return make(from - (to - from), "the 7 days before", `${dateText(from)}-to-${dateText(to - DAY)}`);
    case "today": return make(from - DAY, "yesterday by now", `day-${dateText(from)}`, "Today");
    case "yesterday": return { ...make(from - DAY, "the day before", `day-${dateText(from)}`), previousEnd: from };
    case "one-date": return { ...make(from - DAY, "the day before", `day-${dateText(from)}`), previousEnd: from };
    default: return { ...make(from - (to - from), `the ${days} ${days === 1 ? "day" : "days"} before`, `${picked.from}-to-${picked.to}`), previousEnd: from };
  }
}

/* Sales over time: by hour for one day, by day up to about two months, by month for anything longer */
export function salesOverTime(orders: ReportOrder[], period: Period, now = Date.now()) {
  const last = Math.min(period.end, startOfDay(now) + DAY); // nothing after today
  const days = Math.round((period.end - period.start) / DAY);
  const sumOf = (list: ReportOrder[]) => list.reduce((sum, order) => sum + order.total, 0);
  if (days <= 1) {
    return {
      by: "hour" as const,
      points: Array.from({ length: 15 }, (_, index) => {
        const hour = 8 + index;
        const inHour = orders.filter((order) => new Date(order.placedAt).getHours() === hour);
        return { label: `${hourLabel(hour)} to ${hourLabel(hour + 1)}`, axisLabel: hour > 12 ? String(hour - 12) : String(hour), value: sumOf(inHour), detail: `${inHour.length} orders` };
      }),
    };
  }
  if (days <= 62) {
    const points = [];
    for (let day = new Date(period.start); day.getTime() < last; day.setDate(day.getDate() + 1)) {
      const dayStart = day.getTime(), dayEnd = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime();
      const inDay = orders.filter((order) => order.placedAt >= dayStart && order.placedAt < dayEnd);
      points.push({
        label: dayStart === startOfDay(now) ? "Today" : day.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" }),
        axisLabel: String(day.getDate()), value: sumOf(inDay), detail: `${inDay.length} orders`,
      });
    }
    return { by: "day" as const, points };
  }
  const points = [];
  const first = new Date(period.start);
  for (let month = new Date(first.getFullYear(), first.getMonth(), 1); month.getTime() < last; month.setMonth(month.getMonth() + 1)) {
    const monthStart = Math.max(month.getTime(), period.start), monthEnd = new Date(month.getFullYear(), month.getMonth() + 1, 1).getTime();
    const inMonth = orders.filter((order) => order.placedAt >= monthStart && order.placedAt < monthEnd);
    points.push({
      label: month.toLocaleDateString("en-IN", { month: "long", year: "numeric" }),
      axisLabel: month.toLocaleDateString("en-IN", { month: "short" }), value: sumOf(inMonth), detail: `${inMonth.length} orders`,
    });
  }
  return { by: "month" as const, points };
}

function downloadCsv(orders: ReportOrder[], fileLabel: string, showsPhones: boolean) {
  const quote = (value: string | number) => `"${String(value).replace(/"/g, '""')}"`;
  const header = ["Bill No", "KOT No", "Date", "Time", "Table", "People", "Customer", ...(showsPhones ? ["Phone"] : []), "Items", "Subtotal", "Free drink", "Free dessert", "Reward", "Discount", "Service charge", "CGST", "SGST", "Total", "Paid by", "Status", "Cancel reason", "Cancelled by"];
  const rows = [...orders].sort((a, b) => a.placedAt - b.placedAt).map((order) => {
    const placed = new Date(order.placedAt);
    return [
      order.number, order.kotNumber ?? "", placed.toLocaleDateString("en-CA"), placed.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }),
      order.table, order.peopleCount ?? "", order.isDeletedCustomer ? `${order.customerName} (inactive)` : order.customerName, ...(showsPhones ? [order.customerPhone ? `+91 ${order.customerPhone}` : ""] : []),
      order.items.map((item) => `${item.qty} x ${item.name}`).join("; "),
      order.subtotal, order.drinkOff ?? 0, order.dessertOff ?? 0, order.reward ? rewardText(order.reward) : "", order.discount, order.serviceCharge ?? 0, order.cgst ?? 0, order.sgst ?? 0, order.total, order.paymentMethod ? paidByText(order) : "", // a split bill: "UPI ₹200 + Cash ₹100"
      order.isCancelled ? "Cancelled" : order.paymentStatus === "waiting" ? "Not paid yet" : "Paid",
      order.cancelReason ?? "", order.cancelledBy ?? "",
    ];
  });
  const csv = [header, ...rows].map((row) => row.map(quote).join(",")).join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
  link.download = `demo-cafe-sales-${fileLabel}.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
}

export function ReportsPage({ searchText }: { searchText: string }) {
  const withPhones = canSeeCustomers(useStaffMember());
  const dateFilter = useDateFilter("this-week");
  const period = periodFor(dateFilter.choice, dateFilter.dates);
  // the orders read: the period and the stretch before it (to compare)
  const range: ReportRange = { key: period.key, from: period.previousStart, to: period.end };
  const { state, reload } = useSupabaseData(() => readReports(withPhones, range), REFRESH_EVERY_MS);
  const readFor = state.status === "ready" ? state.data.range.key : "";
  // a new choice reads again; an answer that comes back for an older choice is read again too
  useEffect(() => { if (state.status === "ready" && readFor !== period.key) void reload(); }, [period.key, readFor, state.status, reload]);

  if (state.status === "loading") return <p className={styles["reports-status-message"]} role="status">Loading sales…</p>;
  if (state.status === "problem") {
    return (
      <div className={styles["reports-status-message"]} role="alert">
        <p>We couldn't load the sales. {state.message}</p>
        <AdminButton variant="secondary" onClick={() => void reload()}>Try again</AdminButton>
      </div>
    );
  }
  return (
    <ReportsBoard
      data={state.data} isStale={state.isStale} searchText={searchText}
      dateFilter={dateFilter} period={period}
      isLoadingNewDates={readFor !== period.key}
    />
  );
}

export function ReportsBoard({ data, isStale, searchText, dateFilter, period, isLoadingNewDates = false }: {
  data: ReportsData; isStale: boolean; searchText: string;
  dateFilter: DateFilter; period: Period; isLoadingNewDates?: boolean;
}) {
  const { orders, showsPhones, categoryNames } = data;

  const [categoryFilter, setCategoryFilter] = useState("all");
  const [itemSort, setItemSort] = useState<ItemSortKey>("sold");
  const [customerSort, setCustomerSort] = useState<CustomerSortKey>("spent");
  const [showsAllItems, setShowsAllItems] = useState(false);
  const [showsAllCustomers, setShowsAllCustomers] = useState(false);
  const [isDownloadOpen, setIsDownloadOpen] = useState(false);
  const { toast, showToast } = useAdminToast();

  const inPeriod = orders.filter((order) => order.placedAt >= period.start && order.placedAt < period.end);
  const periodOrders = inPeriod.filter((order) => !order.isCancelled); // the sales
  const cancelledOrders = inPeriod.filter((order) => order.isCancelled);
  // sales: every order's bill, the same as the Dashboard; "waiting" is what hasn't been marked paid on Payments yet
  const sales = periodOrders.reduce((sum, order) => sum + order.total, 0);
  const waitingToPay = periodOrders.filter((order) => order.paymentStatus === "waiting").reduce((sum, order) => sum + order.total, 0);
  const discounts = periodOrders.reduce((sum, order) => sum + order.discount + (order.drinkOff ?? 0) + (order.dessertOff ?? 0), 0);
  const customerCount = new Set(periodOrders.map((order) => order.customerId).filter(Boolean)).size;
  const deletedOrderCount = periodOrders.filter((order) => order.isDeletedCustomer).length;
  // Money given back in the period, on its own: the sales above stay as billed
  const periodRefunds = data.refunds?.filter((refund) => refund.at >= period.start && refund.at < period.end) ?? null;
  const refundedTotal = periodRefunds?.reduce((sum, refund) => sum + refund.amount, 0) ?? 0;
  const refundPoints = (["UPI", "Cash", "Card"] as const).map((method) => {
    const byMethod = periodRefunds?.filter((refund) => refund.method === method) ?? [];
    return { label: method, value: byMethod.reduce((sum, refund) => sum + refund.amount, 0), detail: `${byMethod.length} ${byMethod.length === 1 ? "refund" : "refunds"}` };
  }).filter((point) => point.value > 0).sort((a, b) => b.value - a.value);

  const previousSales = orders
    .filter((order) => !order.isCancelled && order.placedAt >= period.previousStart && order.placedAt < period.previousEnd)
    .reduce((sum, order) => sum + order.total, 0);
  const change = previousSales ? Math.round(((sales - previousSales) / previousSales) * 100) : null;

  const overTime = salesOverTime(periodOrders, period);
  const chartTitle = overTime.by === "hour" ? `Sales by hour, ${dateFilter.choice === "today" ? "today" : period.label}` : overTime.by === "day" ? `Sales per day, ${period.label}` : `Sales per month, ${period.label}`;

  // Sales per category and per item (item prices before the bill discount)
  const categorySales = new Map<string, number>();
  const itemTotals = new Map<string, { id: string; name: string; category: string; sold: number; sales: number }>();
  for (const order of periodOrders) {
    for (const item of order.items) {
      categorySales.set(item.category, (categorySales.get(item.category) ?? 0) + item.price * item.qty);
      const totals = itemTotals.get(item.id) ?? { id: item.id, name: item.name, category: item.category, sold: 0, sales: 0 };
      totals.sold += item.qty;
      totals.sales += item.price * item.qty;
      itemTotals.set(item.id, totals);
    }
  }
  const categoryPoints = [...categorySales.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([category, value]) => ({ label: reportCategoryLabel(category, categoryNames), value }));
  // The item list: the category picked, sorted and numbered, then what the search box asks for
  const words = searchText.trim().toLowerCase();
  const soldCategories = [...new Set([...itemTotals.values()].map((item) => reportCategoryLabel(item.category, categoryNames)))].sort(compareNames);
  const listedItems = [...itemTotals.values()]
    .map((item) => ({ ...item, categoryLabel: reportCategoryLabel(item.category, categoryNames) }))
    .filter((item) => categoryFilter === "all" || item.categoryLabel === categoryFilter)
    .sort((a, b) => (itemSort === "name-az" ? compareNames(a.name, b.name) : itemSort === "name-za" ? compareNames(b.name, a.name) : itemSort === "sales" ? b.sales - a.sales : 0)
      || b.sold - a.sold || b.sales - a.sales)
    .map((item, index) => ({ ...item, place: index + 1 }))
    .filter((item) => !words || item.name.toLowerCase().includes(words) || item.categoryLabel.toLowerCase().includes(words));
  const shownItems = showsAllItems ? listedItems : listedItems.slice(0, TOP_COUNT);
  const methodPoints = [
    ...(["UPI", "Cash", "Card"] as const).map((method) => {
      // a split bill counts under each method it was paid by, with that method's part of it
      const methodOrders = periodOrders.filter((order) => order.paymentStatus === "paid" && (paidAmounts(order)[method] ?? 0) > 0);
      return { label: method, value: methodOrders.reduce((sum, order) => sum + (paidAmounts(order)[method] ?? 0), 0), detail: `${methodOrders.length} orders` };
    }),
    { label: "Not paid yet", value: waitingToPay, detail: `${periodOrders.filter((order) => order.paymentStatus === "waiting").length} orders` },
  ].filter((point) => point.value > 0).sort((a, b) => b.value - a.value);

  // Top customers: who spent the most in the period (deleted accounts belong to nobody)
  const byCustomer = new Map<string, { id: string; name: string; phone: string; orders: number; spent: number; lastVisit: number }>();
  for (const order of periodOrders) {
    if (!order.customerId) continue;
    const totals = byCustomer.get(order.customerId) ?? { id: order.customerId, name: order.customerName, phone: order.customerPhone, orders: 0, spent: 0, lastVisit: 0 };
    totals.orders += 1;
    totals.spent += order.total;
    if (order.placedAt >= totals.lastVisit) { totals.lastVisit = order.placedAt; totals.name = order.customerName; }
    byCustomer.set(order.customerId, totals);
  }
  const phoneWords = words.replace(/\s+/g, "").replace(/^\+91/, "");
  const listedCustomers = [...byCustomer.values()]
    .filter((customer) => !words || customer.name.toLowerCase().includes(words) || (showsPhones && /^\d+$/.test(phoneWords) && customer.phone.includes(phoneWords)))
    .sort((a, b) => (customerSort === "name-az" ? compareNames(a.name, b.name) : customerSort === "name-za" ? compareNames(b.name, a.name) : customerSort === "orders" ? b.orders - a.orders : 0)
      || b.spent - a.spent || b.orders - a.orders);
  const shownCustomers = showsAllCustomers ? listedCustomers : listedCustomers.slice(0, TOP_COUNT);
  /* under a list: the rest of it, or back to the first few */
  const showAllButton = (count: number, showsAll: boolean, setShowsAll: (showsAll: boolean) => void) => count > TOP_COUNT && (
    <div className={styles["report-show-all"]}>
      <AdminButton variant="secondary" isSmall onClick={() => setShowsAll(!showsAll)}>{showsAll ? `Show the first ${TOP_COUNT}` : `Show all ${count}`}</AdminButton>
    </div>
  );

  return (
    <>
      <PageHeaderActions>
        <AdminButton
          Icon={Download}
          onClick={() => setIsDownloadOpen(true)}
        >
          Download reports
        </AdminButton>
      </PageHeaderActions>

      {isStale && <p className={styles["reports-stale-note"]} role="status">We lost the connection for a moment. These may be a little old; they update by themselves.</p>}

      <FilterBar
        searchText={searchText}
        isChanged={dateFilter.isChanged || categoryFilter !== "all" || itemSort !== "sold" || customerSort !== "spent"}
        onClear={() => { dateFilter.reset(); setCategoryFilter("all"); setItemSort("sold"); setCustomerSort("spent"); setShowsAllItems(false); setShowsAllCustomers(false); }}
        note={isLoadingNewDates ? "Loading…" : <><b>{period.label}</b>{["this-week", "this-year"].includes(dateFilter.choice) && " · up to today"}</>}
      >
        <DateSelect filter={dateFilter} choices={DATE_CHOICES} />
        {words && !isLoadingNewDates && (
          <a href="#report-lists" className={styles["report-search-note"]} onClick={(event) => { event.preventDefault(); document.getElementById("report-lists")?.scrollIntoView({ behavior: "smooth" }); }}>
            {listedItems.length} {listedItems.length === 1 ? "item" : "items"} and {listedCustomers.length} {listedCustomers.length === 1 ? "customer" : "customers"} match. See the lists below
          </a>
        )}
      </FilterBar>
      <DateCalendar filter={dateFilter} label="Sales" />

      <div className={isLoadingNewDates ? styles["reports-loading"] : undefined} aria-busy={isLoadingNewDates}>
        <StatCardRow>
          <StatCard label="Sales" value={rupees(sales)} Icon={IndianRupee} note={change === null ? "Nothing to compare yet" : `${change >= 0 ? "▲" : "▼"} ${Math.abs(change)}% vs ${period.compareLabel}`} />
          <StatCard
            label="Orders" value={periodOrders.length} Icon={ReceiptText}
            note={`${customerCount} different ${customerCount === 1 ? "customer" : "customers"}${deletedOrderCount ? `, ${deletedOrderCount} from inactive accounts` : ""}${cancelledOrders.length ? ` · ${cancelledOrders.length} cancelled (not counted)` : ""}`}
          />
          <StatCard label="Average bill" value={rupees(periodOrders.length ? sales / periodOrders.length : 0)} Icon={Wallet} note={waitingToPay ? `${rupees(waitingToPay)} not marked paid yet` : "After offers and rewards"} />
          <StatCard label="Discounts given" value={rupees(discounts)} Icon={TicketPercent} note={`${sales + discounts ? Math.round((discounts / (sales + discounts)) * 100) : 0}% of the menu price, free drinks included`} />
        </StatCardRow>

        <SectionCard title={chartTitle} subtitle="After offers and rewards; cancelled orders left out">
          <ColumnChart
            chartLabel={chartTitle}
            valueHeader="Sales"
            points={overTime.points}
            formatValue={rupees}
            showEveryNthAxisLabel={overTime.by === "hour" ? 2 : overTime.by === "day" && overTime.points.length > 14 ? 3 : 1}
          />
        </SectionCard>

        <div className={styles["report-chart-grid"]}>
          <SectionCard title="Sales by category" subtitle="Menu prices, top 8 categories">
            <RankedBars chartLabel="Sales by category" valueHeader="Sales" points={categoryPoints} formatValue={rupees} />
          </SectionCard>
          <SectionCard title="How customers paid" subtitle="As marked on Payments">
            <RankedBars chartLabel="Sales by payment method" valueHeader="Amount" points={methodPoints} formatValue={rupees} />
          </SectionCard>
        </div>

        {periodRefunds && (
          <SectionCard title="Money given back" subtitle="Refunds from Refunds & complaints, by the day they were given. Sales above stay as billed.">
            <div className={styles["refunds-summary"]}>
              <p className={styles["refunds-total"]}>
                <b>{rupees(refundedTotal)}</b>
                <span>{periodRefunds.length} {periodRefunds.length === 1 ? "refund" : "refunds"}{sales ? ` · ${((refundedTotal / sales) * 100).toFixed(1)}% of sales` : ""}</span>
              </p>
              {refundPoints.length > 0
                ? <RankedBars chartLabel="Refunds by how they were paid back" valueHeader="Amount" points={refundPoints} formatValue={rupees} />
                : <p className={styles["refunds-none"]}>No refunds in these dates.</p>}
            </div>
          </SectionCard>
        )}

        <div id="report-lists" className={styles["report-chart-grid"]}>
          <SectionCard title="Best-selling items" subtitle={`${listedItems.length} ${listedItems.length === 1 ? "item" : "items"} sold in these dates${words ? ` matching "${searchText.trim()}"` : ""}`}>
            <FilterBar searchText="" isChanged={false} onClear={() => {}}>
              <PillSelect
                label="Category" value={categoryFilter} onChange={setCategoryFilter}
                options={[{ value: "all", label: "All categories" }, ...[...new Set([...soldCategories, ...(categoryFilter === "all" ? [] : [categoryFilter])])].map((name) => ({ value: name, label: name }))]}
              />
              <SortSelect label="Sort items by" value={itemSort} onChange={setItemSort} options={ITEM_SORTS} />
            </FilterBar>
            <DataTable
              caption="Best-selling items"
              rows={shownItems}
              rowKey={(item) => item.id}
              emptyMessage={words ? `No items match "${searchText.trim()}".` : "No sales in these dates."}
              columns={[
                { key: "rank", header: "#", render: (item) => item.place },
                { key: "item", header: "Item", isMainColumn: true, render: (item) => <b>{item.name}</b> },
                { key: "category", header: "Category", isHiddenOnSmallTablet: true, render: (item) => item.categoryLabel },
                { key: "sold", header: "Sold", render: (item) => item.sold },
                { key: "sales", header: "Sales", render: (item) => rupees(item.sales) },
              ]}
            />
            {showAllButton(listedItems.length, showsAllItems, setShowsAllItems)}
          </SectionCard>
          <SectionCard title="Top customers" subtitle={`${listedCustomers.length} ${listedCustomers.length === 1 ? "customer" : "customers"} in these dates${words ? ` matching "${searchText.trim()}"` : ""}`}>
            <FilterBar searchText="" isChanged={false} onClear={() => {}}>
              <SortSelect label="Sort customers by" value={customerSort} onChange={setCustomerSort} options={CUSTOMER_SORTS} />
            </FilterBar>
            <DataTable
              caption="Top customers"
              rows={shownCustomers}
              rowKey={(customer) => customer.id}
              emptyMessage={words ? `No customers match "${searchText.trim()}".` : "No customers in these dates."}
              columns={[
                {
                  key: "customer", header: "Customer", isMainColumn: true, render: (customer) => (
                    <span className={styles["customer-cell"]}><b>{customer.name}</b>{showsPhones && customer.phone && <small>{formatPhone(customer.phone)}</small>}</span>
                  ),
                },
                { key: "orders", header: "Orders", render: (customer) => customer.orders },
                { key: "spent", header: "Spent", render: (customer) => rupees(customer.spent) },
              ]}
            />
            {showAllButton(listedCustomers.length, showsAllCustomers, setShowsAllCustomers)}
          </SectionCard>
        </div>

      </div>

      {isDownloadOpen && (
        <DownloadReportModal
          withPhones={showsPhones}
          onClose={() => setIsDownloadOpen(false)}
          onDownload={(chosenOrders, fileLabel, withPhoneNumbers) => {
            downloadCsv(chosenOrders, fileLabel, withPhoneNumbers);
            showToast(`${chosenOrders.length} ${chosenOrders.length === 1 ? "order" : "orders"} downloaded`);
            setIsDownloadOpen(false);
          }}
        />
      )}
      {toast}
    </>
  );
}
