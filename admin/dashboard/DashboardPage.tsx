/* Dashboard, from Supabase: today at a glance — sales, orders, average bill, customers — what is happening right now,
   sales for the last 14 days, best sellers this week and today's busy hours. Checked every 30 seconds, loaded again when
   something changed. */
import { ArrowRight, BellRing, IndianRupee, Armchair, ReceiptText, UsersRound, Wallet } from "lucide-react";
import { StatCard, StatCardRow } from "../components/StatCard";
import { SectionCard } from "../components/SectionCard";
import { AdminButton } from "../components/AdminButton";
import { ColumnChart, RankedBars } from "../components/AdminCharts";
import { useSupabaseData } from "../supabase/useSupabaseData";
import { DAY, rupees, startOfDay } from "../sample-data/sampleCafeHistory";
import { readDashboard, type DashboardData } from "./useDashboardData";
import styles from "./DashboardPage.module.css";

const REFRESH_EVERY_MS = 30_000;
const weekdayName = (time: number) => new Date(time).toLocaleDateString("en-IN", { weekday: "long" });
const hourLabel = (hour: number) => (hour === 12 ? "12 pm" : hour > 12 ? `${hour - 12} pm` : `${hour} am`);

export function DashboardPage() {
  const { state, reload } = useSupabaseData(readDashboard, REFRESH_EVERY_MS, { onlyWhenChanged: true });
  if (state.status === "loading") return <p className={styles["dashboard-status-message"]} role="status">Loading today's numbers…</p>;
  if (state.status === "problem") {
    return (
      <div className={styles["dashboard-status-message"]} role="alert">
        <p>We couldn't load the dashboard. {state.message}</p>
        <AdminButton variant="secondary" onClick={() => void reload()}>Try again</AdminButton>
      </div>
    );
  }
  return <DashboardView data={state.data} isStale={state.isStale} />;
}

function DashboardView({ data, isStale }: { data: DashboardData; isStale: boolean }) {
  const { orders, tableCount, returningCustomerIds } = data;
  const now = Date.now();
  const todayStart = startOfDay(now);

  // Today
  const todayOrders = orders.filter((order) => order.placedAt >= todayStart);
  const todaySales = todayOrders.reduce((sum, order) => sum + order.total, 0);
  const timeIntoDay = now - todayStart;
  const sameTimeLastWeek = orders.filter((order) => order.placedAt >= todayStart - 7 * DAY && order.placedAt < todayStart - 7 * DAY + timeIntoDay);
  const lastWeekSales = sameTimeLastWeek.reduce((sum, order) => sum + order.total, 0);
  const salesChange = lastWeekSales ? Math.round(((todaySales - lastWeekSales) / lastWeekSales) * 100) : 0;
  const todayCustomerIds = [...new Set(todayOrders.map((order) => order.customerId).filter((id): id is string => Boolean(id)))]; // a deleted account's orders have none
  const firstTimers = todayCustomerIds.filter((id) => !returningCustomerIds.has(id));

  // Right now: orders nobody has opened yet (any day), today's orders and sales, tables with guests
  const { newCount, tablesInUse, peopleNow, peopleToday } = data;

  // Sales per day, last 14 days
  const dailySales = Array.from({ length: 14 }, (_, index) => {
    const dayStart = todayStart - (13 - index) * DAY;
    const dayOrders = orders.filter((order) => order.placedAt >= dayStart && order.placedAt < dayStart + DAY);
    const isToday = dayStart === todayStart;
    const date = new Date(dayStart);
    return {
      label: isToday ? "Today" : date.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" }),
      axisLabel: String(date.getDate()),
      value: dayOrders.reduce((sum, order) => sum + order.total, 0),
      detail: `${dayOrders.length} ${dayOrders.length === 1 ? "order" : "orders"}${isToday ? " so far" : ""}`,
    };
  });

  // Best sellers, last 7 days (by number sold)
  const soldByItem = new Map<string, number>();
  for (const order of orders.filter((candidate) => candidate.placedAt >= todayStart - 6 * DAY)) {
    for (const item of order.items) soldByItem.set(item.name, (soldByItem.get(item.name) ?? 0) + item.qty);
  }
  const bestSellers = [...soldByItem.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([label, value]) => ({ label, value }));

  // Orders per hour today, 8 am to 10 pm
  const ordersByHour = Array.from({ length: 15 }, (_, index) => {
    const hour = 8 + index;
    const count = todayOrders.filter((order) => new Date(order.placedAt).getHours() === hour).length;
    return { label: `${hourLabel(hour)} to ${hourLabel(hour + 1)}`, axisLabel: hour > 12 ? String(hour - 12) : String(hour), value: count };
  });

  return (
    <>
      {isStale && <p className={styles["dashboard-stale-note"]} role="status">We can't reach the server right now, so these numbers may be out of date. They will catch up by themselves.</p>}

      <StatCardRow>
        <StatCard
          label="Sales today" value={rupees(todaySales)} Icon={IndianRupee}
          note={lastWeekSales ? `${salesChange >= 0 ? "▲" : "▼"} ${Math.abs(salesChange)}% vs last ${weekdayName(todayStart - 7 * DAY)} by now` : "No sales last week to compare"}
        />
        <StatCard label="Orders today" value={todayOrders.length} Icon={ReceiptText} note={newCount ? `${newCount} new, not opened yet` : todayOrders.length ? "All opened" : "No orders yet today"} />
        <StatCard label="Average bill" value={rupees(todayOrders.length ? todaySales / todayOrders.length : 0)} Icon={Wallet} note="After offers and rewards" />
        <StatCard label="Customers today" value={todayCustomerIds.length} Icon={UsersRound} note={`${firstTimers.length} came for the first time`} />
      </StatCardRow>

      <div className={styles["dashboard-grid"]}>
        <SectionCard title="Sales, last 14 days" subtitle="After offers and rewards">
          <ColumnChart chartLabel="Sales per day, last 14 days" valueHeader="Sales" points={dailySales} formatValue={rupees} />
        </SectionCard>

        <SectionCard title="Right now">
          <ul className={styles["right-now-list"]}>
            <li className={newCount ? styles["right-now-row-urgent"] : ""}>
              <BellRing aria-hidden="true" strokeWidth={1.8} /><span>New orders</span><b>{newCount ?? "–"}</b>
            </li>
            <li><ReceiptText aria-hidden="true" strokeWidth={1.8} /><span>Orders today</span><b>{todayOrders.length}</b></li>
            <li><IndianRupee aria-hidden="true" strokeWidth={1.8} /><span>Sales today</span><b>{rupees(todaySales)}</b></li>
            <li><Armchair aria-hidden="true" strokeWidth={1.8} /><span>Tables in use</span><b>{tablesInUse} of {tableCount}</b></li>
            <li><UsersRound aria-hidden="true" strokeWidth={1.8} /><span>People at tables now</span><b>{peopleNow}</b></li>
            <li><UsersRound aria-hidden="true" strokeWidth={1.8} /><span>People today</span><b>{peopleToday}</b></li>
          </ul>
          <a href="#/live-orders" className={styles["right-now-link"]}>Open live orders <ArrowRight aria-hidden="true" strokeWidth={1.8} /></a>
        </SectionCard>

        <SectionCard title="Best sellers, last 7 days" subtitle="Number sold">
          {bestSellers.length
            ? <RankedBars chartLabel="Best sellers, last 7 days" valueHeader="Sold" points={bestSellers} formatValue={(value) => `${value} sold`} />
            : <p className={styles["dashboard-empty-note"]}>Nothing sold in the last 7 days yet.</p>}
        </SectionCard>

        <SectionCard title="Busy hours today" subtitle="Orders placed in each hour">
          <ColumnChart chartLabel="Orders per hour today" valueHeader="Orders" points={ordersByHour} formatValue={(value) => `${value} ${value === 1 ? "order" : "orders"}`} showEveryNthAxisLabel={2} />
        </SectionCard>
      </div>
    </>
  );
}
