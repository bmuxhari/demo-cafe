/* The Dashboard's real numbers from Supabase: the last 14 days of orders, how many orders nobody has opened yet,
   the tables (and which are in use) and which of today's customers had ordered before today. */
import { adminReadAll, needAdminSupabase } from "../supabase/adminSupabaseRequests";
import { DAY, startOfDay } from "../sample-data/sampleCafeHistory";
import { readNewOrderCount, readOrders, type LiveOrder } from "../live-orders/useLiveOrders";
import { countPeople } from "../tables/tablePeople";
import { readTableSetup, summariseTables } from "../tables/useTablesData";

export type DashboardData = {
  orders: LiveOrder[];
  newCount: number | null;           // null until 025_order-seen.sql has been run
  tableCount: number;                // tables in use by the café (removed ones left out)
  tablesInUse: number;               // with guests: from the first order until everyone has paid or it's cleared
  peopleNow: number;                 // at the tables in use, as the customers entered it (039_people-at-table.sql)
  peopleToday: number;
  returningCustomerIds: Set<string>; // today's customers who had ordered before today
};

export async function readDashboard(): Promise<DashboardData> {
  const supabase = needAdminSupabase();
  const todayStart = startOfDay(Date.now());
  const fourteenDaysAgo = new Date(todayStart - 13 * DAY).toISOString();
  const [orders, tableSetup, newCount] = await Promise.all([
    readOrders((query) => query.gte("placed_at", fourteenDaysAgo)),
    readTableSetup(),
    readNewOrderCount().catch(() => null), // the rest of the dashboard still shows before 025 is run
  ]);
  const todaysOrders = orders.filter((order) => order.placedAt >= todayStart);
  const tables = summariseTables({ ...tableSetup, orders: todaysOrders });
  const todaysCustomerIds = [...new Set(todaysOrders.map((order) => order.customerId).filter((id): id is string => Boolean(id)))]; // a deleted account's orders have none
  const earlierOrders = todaysCustomerIds.length
    ? await adminReadAll<{ customer_id: string }>((from, to) => supabase.from("orders").select("customer_id")
      .in("customer_id", todaysCustomerIds).lt("placed_at", new Date(todayStart).toISOString()).neq("status", "cancelled").order("id").range(from, to))
    : [];
  return {
    orders, newCount,
    tableCount: tables.length,
    tablesInUse: tables.filter((table) => table.state !== "free").length,
    peopleNow: tables.reduce((sum, table) => sum + (table.people ?? 0), 0),
    peopleToday: countPeople(todaysOrders),
    returningCustomerIds: new Set(earlierOrders.map((row) => row.customer_id)),
  };
}
