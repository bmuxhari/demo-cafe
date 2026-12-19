/* Real orders from Supabase for Live orders (and the Dashboard, Tables, Payments, Reports and Customers).
   Orders don't move through steps any more: once placed, an order is "new" until someone on the staff opens it here,
   then it is "seen" for everybody (025_order-seen.sql). The sidebar and the bell show how many are new. */
import { AdminRequestError, adminReadAll, explainSupabaseError, needAdminSupabase } from "../supabase/adminSupabaseRequests";
import { startOfDay } from "../sample-data/sampleCafeHistory";

// Older orders may still say preparing, ready or served from before the steps were taken away; new ones stay "placed"
export type LiveOrderStatus = "placed" | "preparing" | "ready" | "served";
export type LiveOrderItem = { id: string; name: string; price: number; qty: number };
export type LiveOrder = {
  id: string;
  number: number;    // the bill number: carries on from day to day (037_continuous-bill-numbers.sql)
  kotNumber: number; // the kitchen ticket's number: from 1 each day
  table: number;
  peopleCount: number | null; // how many are at the table; null on orders from before 039_people-at-table.sql
  customerId: string | null; // null once the customer has deleted their account (009_push-and-delete.sql)
  customerName: string;
  items: LiveOrderItem[];
  subtotal: number;
  freeDrinkName: string | null; // the drink that came off with drink stars
  drinkOff: number;
  freeDessertName: string | null; // the dessert that came off with dessert stars
  dessertOff: number;
  percent: number;
  usedReward: boolean;          // a star reward was used: a free dessert (older orders: a percent off)
  discount: number;
  serviceCharge: number;        // these three are 0 on orders from before 033_gst-and-daily-bills.sql
  cgst: number;
  sgst: number;
  total: number;                // subtotal − drinkOff − dessertOff − discount + serviceCharge + cgst + sgst
  status: LiveOrderStatus;
  placedAt: number;
  starEarned: boolean;          // a loyalty star
  drinkStarEarned: boolean;
  spin: boolean;          // older orders: ordered enough for a spin of the treat wheel
  prize: string | null;   // older orders: what the wheel gave, once they spun
  reward: OrderReward | null; // the reward this order used (040_rewards.sql)
  starRule: string | null;    // the reward it earned a star for: r249, r499, r999 or r1999
  paidAt: number | null;
  isNew: boolean;         // nobody on the staff has opened it yet (only read by Live orders; false elsewhere)
};

/* A reward an order used: its free item (in the order at ₹0, worth "off") or its money off */
export type OrderReward = { rule: string; name: string; label: string; itemName: string | null; percent: number | null; off: number };
/* "Reward 249" from r249; "First order" for the first-order offer */
export const rewardName = (rule: string) => (rule === "first" ? "First order" : rule === "big" ? "Big order" : `Reward ${rule.replace(/^r/, "")}`);
/* "Reward 499: Guava Zing free", "Reward 1999: 10% off" */
export const rewardText = (reward: OrderReward) => `${reward.name}: ${reward.itemName ? `${reward.itemName} free${reward.percent ? ` + ${reward.percent}% off` : ""}` : reward.label}`;
type RewardPrizeRow = { label?: string; percent?: number | null; item?: { name?: string } | null } | null;

// every column, so the admin keeps working before a migration that adds some has been run (033_gst-and-daily-bills.sql)
export const ORDER_COLUMNS: string = "*, order_items(id, menu_item_id, item_name, unit_price, quantity)";
// Live orders also reads whether each order has been opened (025_order-seen.sql)
const LIVE_COLUMNS = ORDER_COLUMNS + ", seen_at";

type OrderItemRow = { id: number; menu_item_id: string; item_name: string; unit_price: number; quantity: number };
export type OrderRow = {
  id: string; order_number: number; bill_number?: number | null; running_bill_number?: number | null; customer_id: string | null; customer_name: string; table_number: number; people_count?: number | null; paid_at?: string | null;
  subtotal: number; free_drink_name: string | null; drink_off: number; free_dessert_name: string | null; dessert_off: number; discount: number; discount_percent: number; used_reward: boolean; service_charge?: number; cgst?: number; sgst?: number; total: number;
  status: LiveOrderStatus; star_earned: boolean; drink_star_earned: boolean; has_spin: boolean; prize: string | null;
  placed_at: string; seen_at?: string | null; order_items: OrderItemRow[];
  star_rule?: string | null; reward_rule?: string | null; reward_prize?: RewardPrizeRow; reward_off?: number | null; // 040_rewards.sql
};
const toReward = (row: OrderRow): OrderReward | null => row.reward_rule ? {
  rule: row.reward_rule, name: rewardName(row.reward_rule), label: row.reward_prize?.label ?? (row.reward_prize?.percent ? `${row.reward_prize.percent}% off` : "Reward"),
  itemName: row.reward_prize?.item?.name ?? null, percent: row.reward_prize?.percent ?? null, off: row.reward_off ?? 0,
} : null;

export const toLiveOrder = (row: OrderRow): LiveOrder => ({
  id: row.id, number: row.running_bill_number ?? row.bill_number ?? row.order_number,
  kotNumber: row.bill_number ?? row.order_number, // orders.bill_number is the number of the day (033_gst-and-daily-bills.sql)
  table: row.table_number, peopleCount: row.people_count ?? null, customerId: row.customer_id, customerName: row.customer_name,
  items: [...row.order_items].sort((a, b) => a.id - b.id).map((item) => ({ id: item.menu_item_id, name: item.item_name, price: item.unit_price, qty: item.quantity })),
  subtotal: row.subtotal, freeDrinkName: row.free_drink_name, drinkOff: row.drink_off, freeDessertName: row.free_dessert_name, dessertOff: row.dessert_off ?? 0,
  percent: row.discount_percent, usedReward: row.used_reward, discount: row.discount, serviceCharge: row.service_charge ?? 0, cgst: row.cgst ?? 0, sgst: row.sgst ?? 0, total: row.total,
  status: row.status, placedAt: Date.parse(row.placed_at), starEarned: row.star_earned, drinkStarEarned: row.drink_star_earned,
  spin: row.has_spin, prize: row.prize, paidAt: row.paid_at ? Date.parse(row.paid_at) : null, isNew: row.seen_at === null,
  reward: toReward(row), starRule: row.star_rule ?? null,
});

/* Placed orders that match "narrow", oldest first, every one of them (in batches).
   Cancelled orders are left out: they aren't being made, don't use a table and aren't sales (014_order-cancel.sql). */
export async function readOrders(narrow: (query: any) => any, columns = ORDER_COLUMNS): Promise<LiveOrder[]> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const supabase = needAdminSupabase();
  const rows = await adminReadAll<OrderRow>((from, to) =>
    narrow(supabase.from("orders").select(columns).not("placed_at", "is", null).neq("status", "cancelled")).order("placed_at").order("id").range(from, to));
  return rows.map(toLiveOrder);
}

const SEEN_MISSING = "New-order marks aren't set up yet. Run supabase/migrations/025_order-seen.sql in the Supabase SQL Editor.";
const isSeenMissing = (error: { code?: string; message?: string }) => error.code === "42703" || error.code === "PGRST204" || /seen_at/.test(error.message ?? "");

// Sent when an order is opened, cleared from the bell or cancelled, so the bell, the sidebar number (useOrderNotifications.ts)
// and Live orders follow straight away. detail is CLEARED_FROM_BELL when the bell sent it.
export const ORDERS_SEEN_EVENT = "kaapi:orders-seen";
export const CLEARED_FROM_BELL = "bell";

/* How many orders nobody has opened yet (any day): the New card and the Dashboard */
export async function readNewOrderCount(): Promise<number> {
  const { count, error } = await needAdminSupabase().from("orders").select("id", { count: "exact", head: true })
    .not("placed_at", "is", null).neq("status", "cancelled").is("seen_at", null);
  if (error) throw new AdminRequestError(isSeenMissing(error) ? SEEN_MISSING : explainSupabaseError(error));
  return count ?? 0;
}

/* The orders nobody has opened yet (any day), newest first, and how many there are in all: the bell's list */
const NOTIFICATIONS_SHOWN = 50;
export async function readNewOrders(): Promise<{ orders: LiveOrder[]; count: number }> {
  const { data, count, error } = await needAdminSupabase().from("orders").select(LIVE_COLUMNS, { count: "exact" })
    .not("placed_at", "is", null).neq("status", "cancelled").is("seen_at", null).order("placed_at", { ascending: false }).limit(NOTIFICATIONS_SHOWN);
  if (error) throw new AdminRequestError(isSeenMissing(error) ? SEEN_MISSING : explainSupabaseError(error));
  const orders = (data as unknown as OrderRow[]).map(toLiveOrder);
  return { orders, count: count ?? orders.length };
}

/* Today's orders with their new marks (Live orders; the counts and tables are added in useLiveToday.ts) */
export function readTodayLiveOrders(): Promise<LiveOrder[]> {
  const todayStart = new Date(startOfDay(Date.now())).toISOString();
  return readOrders((query) => query.gte("placed_at", todayStart), LIVE_COLUMNS);
}

/* Orders placed between two moments ("to" not included), for dates other than today.
   key says which dates the page asked for, so an answer for older dates is never shown for new ones. */
export type OrderRange = { key: string; from: number; to: number };
export type RangeOrders = { orders: LiveOrder[]; range: OrderRange };
export async function readOrdersBetween(range: OrderRange): Promise<RangeOrders> {
  const orders = await readOrders((query) => query.gte("placed_at", new Date(range.from).toISOString()).lt("placed_at", new Date(range.to).toISOString()), LIVE_COLUMNS);
  return { orders, range };
}

/* Opening an order marks it seen for everybody. Only the first opening counts; a second tap changes nothing. */
export async function markOrderSeen(order: { id: string }): Promise<void> {
  const { error } = await needAdminSupabase().rpc("mark_order_seen", { p_order_id: order.id });
  if (error) throw new AdminRequestError(isSeenMissing(error) || /mark_order_seen/.test(error.message) || error.code === "PGRST202" ? SEEN_MISSING : explainSupabaseError(error));
}

/* "Mark all read" on the bell: every new order placed up to this moment (the newest one on the list), a few at a time */
const MARK_AT_ONCE = 8;
export async function markOrdersSeenUpTo(placedAt: number): Promise<void> {
  const supabase = needAdminSupabase();
  const before = new Date(placedAt + 1).toISOString(); // + 1 ms: the database keeps finer times than JavaScript
  const rows = await adminReadAll<{ id: string }>((from, to) =>
    supabase.from("orders").select("id").not("placed_at", "is", null).neq("status", "cancelled").is("seen_at", null).lt("placed_at", before).order("id").range(from, to));
  for (let at = 0; at < rows.length; at += MARK_AT_ONCE) await Promise.all(rows.slice(at, at + MARK_AT_ONCE).map(markOrderSeen));
}

/* The bell asks Live orders to open an order in full. The page may not be on screen yet: it picks the order up when it is. */
export const OPEN_ORDER_EVENT = "kaapi:open-order";
let orderToOpen: { order: LiveOrder; askedAt: number } | null = null;
export function askToOpenOrder(order: LiveOrder) {
  orderToOpen = { order, askedAt: Date.now() };
  window.location.hash = "#/live-orders";
  window.dispatchEvent(new Event(OPEN_ORDER_EVENT));
}
export function takeOrderToOpen(): LiveOrder | null {
  const asked = orderToOpen;
  orderToOpen = null;
  return asked && Date.now() - asked.askedAt < 30_000 ? asked.order : null; // an old one isn't opened out of the blue
}

/* Cancels an order that isn't paid yet, with the reason (an emergency, the guest had to leave). Owner or manager only.
   Supabase does it in one safe step (cancel_order, 014_order-cancel.sql): the order stays in the records as cancelled,
   isn't a sale any more, and the customer's rewards and stars are put right. Returns whether its table is free now. */
export const CANCEL_REASON_MIN = 5, CANCEL_REASON_MAX = 300;
const CANCEL_PROBLEMS: Record<string, string> = {
  not_allowed: "Only the owner or a manager can cancel an order.",
  reason_needed: `Please write why the order is cancelled (at least ${CANCEL_REASON_MIN} letters).`,
  already_cancelled: "This order was already cancelled.",
  already_paid: "This order is already paid, so it can't be cancelled. It needs a refund instead.",
  order_not_found: "That order isn't there any more.",
};
export async function cancelOrder(order: { id: string }, reason: string): Promise<{ tableFreed: boolean }> {
  const supabase = needAdminSupabase();
  const { data, error } = await supabase.rpc("cancel_order", { p_order_id: order.id, p_reason: reason.trim() });
  if (error) {
    const known = Object.keys(CANCEL_PROBLEMS).find((code) => error.message === code);
    if (known) throw new AdminRequestError(CANCEL_PROBLEMS[known]);
    if (error.code === "PGRST202" || /cancel_order/.test(error.message)) {
      throw new AdminRequestError("Cancelling isn't set up yet. Run supabase/migrations/014_order-cancel.sql in the Supabase SQL Editor.");
    }
    throw new AdminRequestError(explainSupabaseError(error));
  }
  tellCustomer(); // "your order was cancelled" reaches their phone straight away
  return { tableFreed: Boolean((data as { table_freed?: boolean } | null)?.table_freed) };
}

/* asks the ordering server to send the customer their "order cancelled" notification now (server/api.js).
   If it can't be reached, the server still sends it on its next look at the open orders. */
function tellCustomer() {
  fetch("/api/order-news", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}", keepalive: true }).catch(() => {});
}
