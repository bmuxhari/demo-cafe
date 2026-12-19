/* Customers from Supabase: who they are, their stars and rewards (customer_rewards, kept up to date by every order in
   place_customer_order, 040_rewards.sql), and a summary of their orders. Only owners and managers can read customers. */
import { adminRead, adminReadAll, needAdminSupabase } from "../supabase/adminSupabaseRequests";
import { ORDER_COLUMNS, toLiveOrder, type LiveOrder, type OrderRow } from "../live-orders/useLiveOrders";

/* One reward's stars for one customer, while its month runs (an ended month counts as nothing) */
export type CustomerCard = { rule: string; name: string; stars: number; starsNeeded: number; isReady: boolean; endsAt: number | null };

export type CustomerSummary = {
  id: string;
  phone: string;
  name: string;
  since: number;           // when they first logged in
  cards: CustomerCard[];   // the rewards they are collecting stars for, smallest first
  orderCount: number;
  spent: number;
  lastVisit: number | null;
  ordersThisMonth: number;
};
export type CustomersData = { customers: CustomerSummary[]; monthStart: number };

/* This month in India, as 'YYYY-MM' and as the moment it began (stars restart then) */
export function monthInIndia() {
  const month = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 7);
  return { month, start: Date.parse(`${month}-01T00:00:00+05:30`) };
}

type CustomerRow = { id: string; phone: string; name: string; joined_at: string };
type CardRow = { customer_id: string; rule_id: string; stars: number; is_ready: boolean; ends_at: string | null };
type RuleRow = { id: string; name: string; stars_needed: number; min_subtotal: number };
type OrderSumRow = { customer_id: string | null; total: number; placed_at: string };

export async function readCustomers(): Promise<CustomersData> {
  const supabase = needAdminSupabase();
  const { start } = monthInIndia();
  const [customerRows, orderRows, cardRows, ruleRows] = await Promise.all([
    adminReadAll<CustomerRow>((from, to) => supabase.from("customers").select("id, phone, name, joined_at").order("joined_at").order("id").range(from, to)),
    adminReadAll<OrderSumRow>((from, to) => supabase.from("orders").select("customer_id, total, placed_at").not("placed_at", "is", null).neq("status", "cancelled").order("id").range(from, to)), // cancelled orders aren't spending
    // the rewards (040_rewards.sql); none before it has been run
    adminReadAll<CardRow>((from, to) => supabase.from("customer_rewards").select("customer_id, rule_id, stars, is_ready, ends_at").order("customer_id").order("rule_id").range(from, to)).catch(() => [] as CardRow[]),
    supabase.from("reward_rules").select("id, name, stars_needed, min_subtotal").then((answer) => (answer.data ?? []) as RuleRow[]),
  ]);
  const ruleOf = new Map(ruleRows.map((rule) => [rule.id, rule]));
  const cardsByCustomer = new Map<string, CustomerCard[]>();
  for (const row of cardRows) {
    const rule = ruleOf.get(row.rule_id), endsAt = row.ends_at ? Date.parse(row.ends_at) : null;
    if (!rule || row.rule_id === "first" || row.rule_id === "big" || (endsAt !== null && endsAt <= Date.now()) || (!row.stars && !row.is_ready)) continue; // its month is over: nothing left
    cardsByCustomer.set(row.customer_id, [...(cardsByCustomer.get(row.customer_id) ?? []), { rule: rule.id, name: rule.name, stars: row.stars, starsNeeded: rule.stars_needed, isReady: row.is_ready, endsAt }]);
  }
  const minOf = (card: CustomerCard) => ruleOf.get(card.rule)?.min_subtotal ?? 0;
  const ordersByCustomer = new Map<string, OrderSumRow[]>(); // orders from deleted accounts belong to nobody
  for (const row of orderRows) if (row.customer_id) ordersByCustomer.set(row.customer_id, [...(ordersByCustomer.get(row.customer_id) ?? []), row]);

  const customers = customerRows.map((row): CustomerSummary => {
    const orders = ordersByCustomer.get(row.id) ?? [];
    const times = orders.map((order) => Date.parse(order.placed_at));
    return {
      id: row.id, phone: row.phone, name: row.name, since: Date.parse(row.joined_at),
      cards: (cardsByCustomer.get(row.id) ?? []).sort((a, b) => minOf(a) - minOf(b)),
      orderCount: orders.length,
      spent: orders.reduce((sum, order) => sum + order.total, 0),
      lastVisit: times.length ? Math.max(...times) : null,
      ordersThisMonth: times.filter((time) => time >= start).length,
    };
  });
  return { customers, monthStart: start };
}

/* One customer's 10 most recent orders, newest first, for the "See orders" window */
export async function readCustomerOrders(customerId: string): Promise<LiveOrder[]> {
  const rows = await adminRead(needAdminSupabase().from("orders").select(ORDER_COLUMNS)
    .eq("customer_id", customerId).not("placed_at", "is", null).order("placed_at", { ascending: false }).limit(10));
  return (rows as unknown as OrderRow[]).map(toLiveOrder);
}
