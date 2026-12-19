/* Tables, from Supabase: today's orders, when each table was last cleared (supabase/migrations/005_table-clearings.sql)
   and how many tables the cafe has (cafe_settings). A table is in use from its first order of the day after it was last cleared. */
import { AdminRequestError, adminRead, adminSave, explainSupabaseError, needAdminSupabase } from "../supabase/adminSupabaseRequests";
import { startOfDay } from "../sample-data/sampleCafeHistory";
import { readOrders, type LiveOrder } from "../live-orders/useLiveOrders";
import { peopleAtTable } from "./tablePeople";
import { setTableQrKeys } from "./tableQrCodes";
import { DEFAULT_STICKER_NOTE } from "./tableStickerNote";
import { TAKEAWAY } from "./tableLabel";

export type TablesData = {
  orders: LiveOrder[];                      // today's orders, oldest first
  tableCount: number;                       // the highest table number
  removedTables: number[];                  // numbers taken out (010_removed-tables.sql); the rest of 1 to tableCount are in use
  canRemoveAnyTable: boolean;               // false until 010_removed-tables.sql has been run: then only the last table can go
  clearedAt: Record<number, number>;        // table number → when it was last cleared
  stickerNote: string;                      // the offers printed on the QR stickers (Settings; 026_qr-sticker-note.sql), "" for none
};

export type TableState = "free" | "in-use";
export type TableSummary = { number: number; state: TableState; orders: LiveOrder[]; guests: string; people: number | null; total: number; seatedAt: number | null };

/* the tables in use: 1 to tableCount, less the removed ones */
export const tableNumbersInUse = ({ tableCount, removedTables }: Pick<TablesData, "tableCount" | "removedTables">) =>
  Array.from({ length: tableCount }, (_, index) => index + 1).filter((number) => !removedTables.includes(number));

/* Every table in use: its orders since it was last cleared, and whether it's free or in use.
   Orders have no served step any more, so a table is in use from its first order until everyone there has paid
   (Supabase clears it then) or staff clear it. */
export function summariseTables(data: Pick<TablesData, "orders" | "clearedAt" | "tableCount" | "removedTables">): TableSummary[] {
  return tableNumbersInUse(data).map((number) => summariseTable(number, data));
}
function summariseTable(number: number, { orders, clearedAt }: Pick<TablesData, "orders" | "clearedAt">): TableSummary {
  const tableOrders = orders.filter((order) => order.table === number && order.placedAt > (clearedAt[number] ?? 0));
  const state: TableState = tableOrders.length === 0 ? "free" : "in-use";
  return {
    number, state, orders: tableOrders,
    guests: [...new Set(tableOrders.map((order) => order.customerName))].join(", "),
    people: peopleAtTable(tableOrders),
    total: tableOrders.reduce((sum, order) => sum + order.total, 0),
    seatedAt: tableOrders[0]?.placedAt ?? null,
  };
}
/* Walk-in takeaways waiting to be paid (table 0, 046_walk-in-orders.sql): "in use" while any is open. Paying the last one,
   or clearing it, empties it again, like a table. */
export const summariseTakeaway = (data: Pick<TablesData, "orders" | "clearedAt">) => summariseTable(TAKEAWAY, data);

type ClearingRow ={ table_number: number; cleared_at: string };

export async function readTables(): Promise<TablesData> {
  const todayStart = new Date(startOfDay(Date.now())).toISOString();
  const [orders, setup] = await Promise.all([
    readOrders((query) => query.gte("placed_at", todayStart)),
    readTableSetup(),
  ]);
  return { orders, ...setup };
}

/* Everything about the tables but the orders, for pages that load the orders themselves (Live orders, the Dashboard) */
export async function readTableSetup(): Promise<Omit<TablesData, "orders">> {
  const [clearings, settings, qrKeys] = await Promise.all([
    readClearings(),
    adminRead(needAdminSupabase().from("cafe_settings").select("*").maybeSingle()), // every column: removed_tables may not exist yet
    readTableQrKeys(),
  ]);
  setTableQrKeys(qrKeys); // the QR links and stickers carry each table's code
  const row = settings as { table_count: number; removed_tables?: number[]; sticker_note?: string | null } | null;
  return {
    tableCount: row?.table_count ?? 0,
    removedTables: row?.removed_tables ?? [],
    canRemoveAnyTable: Array.isArray(row?.removed_tables),
    clearedAt: Object.fromEntries(clearings.map((row) => [row.table_number, Date.parse(row.cleared_at)])),
    // before 026 is run the column isn't there: print the agreed wording; once it is, what the owner saved ("" for none)
    stickerNote: row && "sticker_note" in row ? row.sticker_note ?? "" : DEFAULT_STICKER_NOTE,
  };
}

// Says plainly when 005_table-clearings.sql hasn't been run yet, instead of a vague "didn't work"
async function readClearings(): Promise<ClearingRow[]> {
  const { data, error } = await needAdminSupabase().from("table_clearings").select("table_number, cleared_at");
  if (error) {
    const isMissing = error.code === "PGRST205" || error.code === "42P01";
    throw new AdminRequestError(isMissing
      ? "Tables aren't set up in Supabase yet. Run supabase/migrations/005_table-clearings.sql in the Supabase SQL Editor."
      : explainSupabaseError(error));
  }
  return data as ClearingRow[];
}

/* each table's secret code for its QR link (027_qr-ordering.sql); none until that migration has been run */
async function readTableQrKeys(): Promise<Record<number, string>> {
  const { data, error } = await needAdminSupabase().from("table_qr_keys").select("table_number, qr_key");
  if (error) {
    if (error.code === "PGRST205" || error.code === "42P01") return {};
    throw new AdminRequestError(explainSupabaseError(error));
  }
  return Object.fromEntries((data as { table_number: number; qr_key: string }[]).map((row) => [row.table_number, row.qr_key]));
}

/* Adding or removing tables. Each table's ordering link and QR code come from its number, so a new table gets them
   by itself, and no table is ever renumbered: a removed number is kept free (removed_tables), so every other printed
   sticker keeps working. Only owners and managers may change it. The live site picks it up within 30 seconds. */
export const MAX_TABLES = 200; // the database allows table numbers up to 200

/* the numbers "Add table" gives next: removed ones first (their old stickers work again), then new ones */
export function nextTableNumbers(data: TablesData, count: number): number[] {
  const reused = [...data.removedTables].sort((a, b) => a - b).slice(0, count);
  const fresh = Array.from({ length: count - reused.length }, (_, index) => data.tableCount + index + 1);
  return [...reused, ...fresh];
}

export async function addTables(data: TablesData, count: number): Promise<number[]> {
  const numbers = nextTableNumbers(data, count);
  const highest = Math.max(data.tableCount, ...numbers);
  if (highest > MAX_TABLES) throw new AdminRequestError(`Table numbers can go up to ${MAX_TABLES}.`);
  await saveTables(data, highest, data.removedTables.filter((number) => !numbers.includes(number)));
  return numbers;
}

export async function removeTable(data: TablesData, tableNumber: number): Promise<void> {
  if (tableNumbersInUse(data).length <= 1) throw new AdminRequestError("The café needs at least one table.");
  let tableCount = data.tableCount;
  let removed = [...data.removedTables, tableNumber];
  if (tableNumber === tableCount) { // the last table: the count goes down, past any removed numbers just below it
    while (removed.includes(tableCount)) { removed = removed.filter((number) => number !== tableCount); tableCount--; }
  } else if (!data.canRemoveAnyTable) {
    throw new AdminRequestError("To remove a table that isn't the last one, run supabase/migrations/010_removed-tables.sql in the Supabase SQL Editor first.");
  }
  await saveTables(data, tableCount, removed);
}

async function saveTables(data: TablesData, tableCount: number, removedTables: number[]) {
  const change = data.canRemoveAnyTable ? { table_count: tableCount, removed_tables: [...removedTables].sort((a, b) => a - b) } : { table_count: tableCount };
  await adminSave(needAdminSupabase().from("cafe_settings").update(change).eq("id", true).select("id"), { mustChangeRows: true });
}

/* Marks the table as cleared now (the database's clock). Any active staff member may do this. */
export async function clearTable(tableNumber: number): Promise<void> {
  const supabase = needAdminSupabase();
  await adminSave(
    supabase.from("table_clearings").upsert({ table_number: tableNumber }, { onConflict: "table_number" }).select("table_number"),
    { mustChangeRows: true },
  );
}
