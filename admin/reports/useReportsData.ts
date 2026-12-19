/* Real sales from Supabase for the Reports page: every order in the chosen dates and in the same length of time
   just before them (to compare), with its items, how it was paid, each item's menu category and, for owners and
   managers, the customer's phone number. Orders from deleted accounts stay in the sales under the name on the order,
   marked inactive. Cancelled orders (014_order-cancel.sql) come too, marked, so the page can list them; they are never
   counted as sales. Refunds (024_staff-settings-refunds.sql) come on their own: sales stay as billed. */
import { adminReadAll, needAdminSupabase } from "../supabase/adminSupabaseRequests";
import { ORDER_COLUMNS, toLiveOrder, type OrderRow } from "../live-orders/useLiveOrders";
import { readRefundsBetween, type RefundGiven } from "../refunds/useRefundsData";
import { type HistoryOrder, type PaymentMethod, type PaymentSplit } from "../sample-data/sampleCafeHistory";

export type ReportOrder = HistoryOrder & {
  customerId: string | null;          // null once the customer deleted their account
  isDeletedCustomer: boolean;
  isCancelled: boolean;
};
/* from, to: the moments the report reads between (to not included). key: which choice on the page asked for it. */
export type ReportRange = { key: string; from: number; to: number };
export type ReportsData = {
  orders: ReportOrder[]; showsPhones: boolean; range: ReportRange;
  categoryNames: Record<string, string>; // menu category id → its name, from the database
  refunds: RefundGiven[] | null;         // null: refunds aren't set up yet, or this login can't see them
};

type ReportRow = OrderRow & {
  paid_at?: string | null; payment_method?: PaymentMethod | null; payment_split?: PaymentSplit | null;
  cancel_reason?: string | null; cancelled_by_name?: string | null; cancelled_at?: string | null;
};

/* withPhones: only owners and managers can read customers (Supabase hides them from everyone else) */
export async function readReports(withPhones: boolean, range: ReportRange): Promise<ReportsData> {
  const supabase = needAdminSupabase();
  const readOrders = (columns: string) => adminReadAll<ReportRow>((from, to) =>
    supabase.from("orders").select(columns).not("placed_at", "is", null)
      .gte("placed_at", new Date(range.from).toISOString()).lt("placed_at", new Date(range.to).toISOString())
      .order("placed_at").order("id").range(from, to)
      .overrideTypes<ReportRow[], { merge: false }>());
  const [rows, menuRows, customerRows, categoryRows, refunds] = await Promise.all([
    // payments come from 013 and cancelling from 014; without them, bills show as not paid and none as cancelled
    readOrders(`${ORDER_COLUMNS}, paid_at, payment_method, cancel_reason, cancelled_by_name, cancelled_at`)
      .catch(() => readOrders(`${ORDER_COLUMNS}, paid_at, payment_method`))
      .catch(() => readOrders(ORDER_COLUMNS)),
    adminReadAll<{ id: string; category_id: string }>((from, to) => supabase.from("menu_items").select("id, category_id").order("id").range(from, to)),
    withPhones
      ? adminReadAll<{ id: string; phone: string }>((from, to) => supabase.from("customers").select("id, phone").order("id").range(from, to))
      : Promise.resolve([]),
    adminReadAll<{ id: string; name: string }>((from, to) => supabase.from("menu_categories").select("id, name").order("id").range(from, to)),
    readRefundsBetween(range.from, range.to),
  ]);
  const categoryOf = new Map(menuRows.map((item) => [item.id, item.category_id]));
  const phoneOf = new Map(customerRows.map((customer) => [customer.id, customer.phone]));

  const orders = rows.map((row): ReportOrder => {
    const order = toLiveOrder(row);
    const isDeletedCustomer = !row.customer_id;
    const isCancelled = (row.status as string) === "cancelled";
    return {
      id: order.id, number: order.number, kotNumber: order.kotNumber, table: order.table, peopleCount: order.peopleCount,
      customerId: row.customer_id, isDeletedCustomer, isCancelled,
      customerName: order.customerName, isInactiveCustomer: isDeletedCustomer,
      customerPhone: row.customer_id ? phoneOf.get(row.customer_id) ?? "" : "",
      items: order.items.map((item) => ({ ...item, category: categoryOf.get(item.id) ?? "other" })), // an item since taken off the menu: "other"
      subtotal: order.subtotal, freeDrinkName: order.freeDrinkName, drinkOff: order.drinkOff, freeDessertName: order.freeDessertName, dessertOff: order.dessertOff, reward: order.reward,
      percent: order.percent, usedReward: order.usedReward, discount: order.discount, serviceCharge: order.serviceCharge, cgst: order.cgst, sgst: order.sgst, total: order.total, placedAt: order.placedAt,
      paymentMethod: row.paid_at ? row.payment_method ?? null : null,
      paymentSplit: row.paid_at ? row.payment_split ?? null : null, // 042_split-payments.sql
      paymentStatus: isCancelled ? "cancelled" : row.paid_at ? "paid" : "waiting",
      refundedAmount: 0, // refunds are shown on their own (data.refunds); the bill stays as billed
      starEarned: order.starEarned,
      cancelReason: row.cancel_reason ?? null, cancelledBy: row.cancelled_by_name ?? null,
      cancelledAt: row.cancelled_at ? Date.parse(row.cancelled_at) : null,
    };
  });
  return { orders, showsPhones: withPhones, range, categoryNames: Object.fromEntries(categoryRows.map((row) => [row.id, row.name])), refunds };
}
