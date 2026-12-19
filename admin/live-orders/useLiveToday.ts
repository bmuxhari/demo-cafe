/* What the top of Live orders shows, read every few seconds: how many orders are new (nobody has opened them yet),
   today's orders and sales, and how many tables are in use: from a table's first order until everyone there has paid
   or staff clear it (Tables page). Today's orders are loaded once and used for both the list and the tables. */
import { readTableSetup, summariseTables } from "../tables/useTablesData";
import { readNewOrderCount, readTodayLiveOrders, type LiveOrder } from "./useLiveOrders";

export type LiveToday = { newCount: number; orders: LiveOrder[]; tablesInUse: number; peopleNow: number; tables: number[] };

export async function readLiveToday(): Promise<LiveToday> {
  const newCount = await readNewOrderCount(); // first, so a missing 025_order-seen.sql is told plainly
  const [orders, tableSetup] = await Promise.all([readTodayLiveOrders(), readTableSetup()]);
  const summaries = summariseTables({ ...tableSetup, orders });
  return {
    newCount, orders,
    tablesInUse: summaries.filter((table) => table.state !== "free").length,
    peopleNow: summaries.reduce((sum, table) => sum + (table.people ?? 0), 0),
    tables: summaries.map((table) => table.number),
  };
}
