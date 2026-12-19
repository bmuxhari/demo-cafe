/* Real bills from Supabase for the Payments page: the orders on the dates picked, each waiting to pay, paid or cancelled,
   plus any older bill still not paid
   (paid_at and payment_method, supabase/migrations/013_admin-alerts-and-payments.sql; cancelling, 014_order-cancel.sql).
   Marking the last unpaid order on a table as paid frees the table for the next guests (a database trigger does it). */
import { adminReadAll, AdminRequestError, explainSupabaseError, needAdminSupabase } from "../supabase/adminSupabaseRequests";
import { ORDER_COLUMNS, toLiveOrder, type OrderRow } from "../live-orders/useLiveOrders";
import { DAY, startOfDay, type HistoryOrder, type PaymentMethod, type PaymentSplit } from "../sample-data/sampleCafeHistory";

export const PAYMENT_DAYS = 30; // when no dates are given: the last 30 days
const NOT_SET_UP = "Payments aren't set up yet. Run supabase/migrations/013_admin-alerts-and-payments.sql in the Supabase SQL Editor.";
const CANCEL_COLUMNS = ", cancel_reason, cancelled_by_name, cancelled_at";

type PaymentRow = OrderRow & {
  paid_at: string | null; payment_method: PaymentMethod | null; payment_split?: PaymentSplit | null;
  payment_edited_at?: string | null; payment_edited_by_name?: string | null; payment_edit_reason?: string | null;
  cancel_reason?: string | null; cancelled_by_name?: string | null; cancelled_at?: string | null;
};

export const toBill = (row: PaymentRow): HistoryOrder => {
  const order = toLiveOrder(row);
  const isCancelled = (row.status as string) === "cancelled";
  return {
    id: order.id, number: order.number, kotNumber: order.kotNumber, table: order.table, customerPhone: "", customerName: order.customerName,
    isInactiveCustomer: !order.customerId,
    items: order.items.map((item) => ({ ...item, category: "" })),
    subtotal: order.subtotal, freeDrinkName: order.freeDrinkName, drinkOff: order.drinkOff, freeDessertName: order.freeDessertName, dessertOff: order.dessertOff, reward: order.reward,
    percent: order.percent, usedReward: order.usedReward, discount: order.discount, serviceCharge: order.serviceCharge, cgst: order.cgst, sgst: order.sgst, total: order.total, placedAt: order.placedAt,
    paymentMethod: row.paid_at ? row.payment_method : null,
    paymentSplit: row.paid_at ? row.payment_split ?? null : null,
    paymentEdit: row.paid_at && row.payment_edited_at ? { at: Date.parse(row.payment_edited_at), by: row.payment_edited_by_name ?? null, reason: row.payment_edit_reason ?? "" } : null,
    paymentStatus: isCancelled ? "cancelled" : row.paid_at ? "paid" : "waiting",
    refundedAmount: 0, starEarned: order.starEarned,
    cancelReason: row.cancel_reason ?? null, cancelledBy: row.cancelled_by_name ?? null,
    cancelledAt: row.cancelled_at ? Date.parse(row.cancelled_at) : null,
  };
};

/* The dates the page shows: from (included) up to "to" (not included), as times. key tells one choice from another. */
export type PaymentRange = { key: string; from: number; to: number };
export type PaymentsData = { bills: HistoryOrder[]; olderUnpaid: HistoryOrder[]; range: PaymentRange };
export const lastDaysRange = (days: number, now = Date.now()): PaymentRange => {
  const from = startOfDay(now) - (days - 1) * DAY;
  return { key: `last-${days}:${from}`, from, to: startOfDay(now) + DAY };
};

type Narrow = (query: any) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
async function readBills(narrow: Narrow): Promise<HistoryOrder[]> {
  const supabase = needAdminSupabase();
  const read = (extra: string) => adminReadAll<PaymentRow>((from, to) =>
    narrow(supabase.from("orders").select(`${ORDER_COLUMNS}, paid_at, payment_method${extra}`).not("placed_at", "is", null))
      .order("placed_at").order("id").range(from, to)); // rows typed by adminReadAll<PaymentRow>
  try {
    // the cancel columns come from 014; until it's run, bills show without them
    const rows = await read(CANCEL_COLUMNS).catch(() => read(""));
    return rows.map(toBill);
  } catch (problem) {
    // paid_at isn't there yet: 013 hasn't been run
    const { error } = await supabase.from("orders").select("paid_at").limit(1);
    if (error?.code === "42703" || /paid_at/.test(error?.message ?? "")) throw new AdminRequestError(NOT_SET_UP);
    throw problem;
  }
}

/* The bills placed in the range (paid, yet to pay and cancelled) */
export function readPayments(range: PaymentRange = lastDaysRange(PAYMENT_DAYS)): Promise<HistoryOrder[]> {
  return readBills((query) => query.gte("placed_at", new Date(range.from).toISOString()).lt("placed_at", new Date(range.to).toISOString()));
}

/* For the page: the bills in the range, and any bill from before it that still hasn't been paid (so none is missed) */
export async function readPaymentsPage(range: PaymentRange): Promise<PaymentsData> {
  const [bills, olderUnpaid] = await Promise.all([
    readPayments(range),
    readBills((query) => query.lt("placed_at", new Date(range.from).toISOString()).is("paid_at", null).neq("status", "cancelled")),
  ]);
  return { bills, olderUnpaid, range };
}

/* Takes the service charge off a bill that isn't paid yet, or puts it back (036_bill-service-charge.sql works out the GST
   and the total again). With 051 it changes every unpaid order on the bill, and orders that join it later follow.
   The customer's bill on their phone follows within a few seconds. */
const CHARGE_PROBLEMS: Record<string, string> = {
  not_allowed: "You can't change the service charge with your login. Ask the owner.",
  order_not_found: "That order isn't there any more.",
  already_cancelled: "This order was cancelled, so its bill can't change.",
  already_paid: "This bill is already paid, so it can't change. It needs a refund instead.",
  no_charges_on_bill: "This bill is from before GST and the service charge, so it has none to change.",
};
export async function setServiceCharge(bill: HistoryOrder, isOn: boolean): Promise<{ total: number }> {
  const { data, error } = await needAdminSupabase().rpc("set_bill_service_charge", { p_order_id: bill.id, p_is_on: isOn });
  if (error) {
    if (CHARGE_PROBLEMS[error.message]) throw new AdminRequestError(CHARGE_PROBLEMS[error.message]);
    if (error.code === "PGRST202") throw new AdminRequestError("Changing the service charge isn't set up yet. Run supabase/migrations/036_bill-service-charge.sql in the Supabase SQL Editor.");
    throw new AdminRequestError(explainSupabaseError(error));
  }
  return { total: data as number };
}

/* How much each method paid on a bill: its split (042_split-payments.sql), or all of it by its one method. Payments and
   Reports add these up, so a ₹300 bill paid ₹200 by UPI and ₹100 in cash counts ₹200 under UPI and ₹100 under cash. */
export const PAY_METHODS: PaymentMethod[] = ["UPI", "Cash", "Card"];
export function paidAmounts(bill: Pick<HistoryOrder, "paymentMethod" | "paymentSplit" | "total">): PaymentSplit {
  if (bill.paymentSplit && Object.keys(bill.paymentSplit).length) return bill.paymentSplit;
  return bill.paymentMethod ? { [bill.paymentMethod]: bill.total } : {};
}
/* "UPI ₹200 + Cash ₹100", or just "UPI" */
export const paidByText = (bill: Pick<HistoryOrder, "paymentMethod" | "paymentSplit" | "total">) => {
  const split = bill.paymentSplit && Object.keys(bill.paymentSplit).length > 1 ? bill.paymentSplit : null;
  return split ? PAY_METHODS.filter((method) => split[method]).map((method) => `${method} ₹${split[method]!.toLocaleString("en-IN")}`).join(" + ") : bill.paymentMethod ?? "";
};

/* Pays one order, or every unpaid order of a table together, by one method or split over several
   (pay_orders, 042_split-payments.sql). Money for a whole table is shared out over its orders, oldest first.
   Returns whether the table is now free (every order on it paid). */
const PAY_PROBLEMS: Record<string, string> = {
  not_allowed: "Your login can't take payments.",
  bad_payment: "Please check the amounts: whole rupees, none below zero.",
  amounts_dont_match: "The amounts don't add up to the bill. Please check them.",
  already_paid: "This bill was paid a moment ago, on another screen.",
  already_cancelled: "This order was cancelled, so it can't be paid.",
  different_tables: "These orders are from different tables.",
  order_not_found: "That order isn't there any more.",
};
export async function payOrders(orderIds: string[], payments: PaymentSplit): Promise<{ tableFreed: boolean }> {
  const { data, error } = await needAdminSupabase().rpc("pay_orders", { p_order_ids: orderIds, p_payments: payments });
  if (error) {
    if (PAY_PROBLEMS[error.message]) throw new AdminRequestError(PAY_PROBLEMS[error.message]);
    if (error.code === "PGRST202") throw new AdminRequestError("Split payments aren't set up yet. Run supabase/migrations/042_split-payments.sql in the Supabase SQL Editor.");
    throw new AdminRequestError(explainSupabaseError(error));
  }
  return { tableFreed: Boolean((data as { table_freed?: boolean } | null)?.table_freed) };
}

/* One row per bill: a table's orders share one bill number (051_one-bill-per-table.sql), so they come together as one
   bill, with its orders in `orders` (oldest first). Its money is the orders that weren't cancelled; it's cancelled only
   when all of them were, and paid once every other one is. A bill of one order stays as it is. */
export function groupBills(orders: HistoryOrder[]): HistoryOrder[] {
  const bills = new Map<string, HistoryOrder[]>();
  for (const order of orders) {
    const key = `${order.table}:${order.number}`;
    bills.set(key, [...(bills.get(key) ?? []), order]);
  }
  return [...bills.values()].map((parts) => (parts.length === 1 ? parts[0] : mergeBill(parts)));
}
function mergeBill(parts: HistoryOrder[]): HistoryOrder {
  const all = [...parts].sort((a, b) => a.placedAt - b.placedAt);
  const live = all.filter((order) => order.paymentStatus !== "cancelled");
  const counted = live.length ? live : all;
  const sum = (value: (order: HistoryOrder) => number | undefined) => counted.reduce((total, order) => total + (value(order) ?? 0), 0);
  const status = !live.length ? "cancelled" : live.some((order) => order.paymentStatus === "waiting") ? "waiting" : "paid";
  const paid: PaymentSplit = {};
  if (status === "paid") for (const order of live) for (const [method, amount] of Object.entries(paidAmounts(order)) as [PaymentMethod, number][]) paid[method] = (paid[method] ?? 0) + amount;
  const most = PAY_METHODS.filter((method) => paid[method] !== undefined).sort((a, b) => paid[b]! - paid[a]!)[0] ?? null;
  const offered = counted.find((order) => order.discount > 0);
  const edits = counted.map((order) => order.paymentEdit).filter((edit) => edit) as NonNullable<HistoryOrder["paymentEdit"]>[];
  const first = counted.find((order) => order.paymentStatus === "waiting") ?? counted[0]; // the service charge changes through an unpaid one
  return {
    ...first,
    orders: all,
    kotNumbers: all.map((order) => order.kotNumber).filter((kot): kot is number => kot !== undefined),
    customerName: [...new Set(counted.map((order) => order.customerName))].join(", "),
    isInactiveCustomer: counted.every((order) => order.isInactiveCustomer),
    peopleCount: Math.max(0, ...counted.map((order) => order.peopleCount ?? 0)) || null,
    items: counted.flatMap((order) => order.items),
    subtotal: sum((order) => order.subtotal), drinkOff: sum((order) => order.drinkOff), dessertOff: sum((order) => order.dessertOff),
    freeDrinkName: counted.find((order) => order.freeDrinkName)?.freeDrinkName ?? null,
    freeDessertName: counted.find((order) => order.freeDessertName)?.freeDessertName ?? null,
    reward: counted.find((order) => order.reward)?.reward ?? null,
    percent: offered?.percent ?? 0, usedReward: counted.some((order) => order.usedReward), discount: sum((order) => order.discount),
    serviceCharge: sum((order) => order.serviceCharge), cgst: sum((order) => order.cgst), sgst: sum((order) => order.sgst), total: sum((order) => order.total),
    placedAt: all[0].placedAt,
    paymentStatus: status,
    paymentMethod: status === "paid" ? most : null,
    paymentSplit: status === "paid" && Object.keys(paid).length > 1 ? paid : null,
    paymentEdit: edits.sort((a, b) => b.at - a.at)[0] ?? null,
    refundedAmount: sum((order) => order.refundedAmount), starEarned: counted.some((order) => order.starEarned),
    cancelReason: status === "cancelled" ? all[0].cancelReason ?? null : null,
    cancelledBy: status === "cancelled" ? all[0].cancelledBy ?? null : null,
    cancelledAt: status === "cancelled" ? all[0].cancelledAt ?? null : null,
  };
}
/* the orders on a bill that weren't cancelled (a bill of one order: itself) */
export const liveOrdersOf = (bill: HistoryOrder) => (bill.orders ?? [bill]).filter((order) => order.paymentStatus !== "cancelled");

/* The "Paid by" column: UPI, Cash, Card, or Split when more than one method paid it */
export const isSplitBill = (bill: Pick<HistoryOrder, "paymentSplit">) => Boolean(bill.paymentSplit && Object.keys(bill.paymentSplit).length > 1);
export const paidByLabel = (bill: Pick<HistoryOrder, "paymentMethod" | "paymentSplit">) => isSplitBill(bill) ? "Split" : bill.paymentMethod ?? "";

/* The owner or a manager changes how a paid bill was paid, with the reason (edit_payment, 044_payment-edits.sql).
   The new amounts must add up to the bill. Every change is kept in payment_edits. */
export const PAYMENT_EDIT_REASON_MIN = 3;
export const PAYMENT_EDIT_REASON_MAX = 300;
const EDIT_PROBLEMS: Record<string, string> = {
  not_allowed: "Only the owner or a manager can change a payment.",
  reason_needed: "Please write why the payment is changing.",
  reason_too_long: `Please keep the reason under ${PAYMENT_EDIT_REASON_MAX} letters.`,
  bad_payment: "Please check the amounts: whole rupees, none below zero.",
  amounts_dont_match: "The amounts don't add up to the bill. Please check them.",
  no_change: "That's how the bill is paid already. Pick the new way it was paid.",
  not_paid: "This bill isn't paid yet. Take the payment on Tables.",
  already_cancelled: "This order was cancelled, so its payment can't change.",
  order_not_found: "That order isn't there any more.",
  different_bills: "These orders aren't on one bill.",
};
/* A bill of several orders changes them together (edit_bill_payment, 051_one-bill-per-table.sql): the money is shared
   out over them oldest first, as when it was paid. */
export async function editPayment(bill: HistoryOrder, payments: PaymentSplit, reason: string): Promise<void> {
  const parts = liveOrdersOf(bill);
  const { error } = parts.length > 1
    ? await needAdminSupabase().rpc("edit_bill_payment", { p_order_ids: parts.map((order) => order.id), p_payments: payments, p_reason: reason })
    : await needAdminSupabase().rpc("edit_payment", { p_order_id: parts[0]?.id ?? bill.id, p_payments: payments, p_reason: reason });
  if (error) {
    if (EDIT_PROBLEMS[error.message]) throw new AdminRequestError(EDIT_PROBLEMS[error.message]);
    if (error.code === "PGRST202") throw new AdminRequestError(parts.length > 1
      ? "Editing a bill of several orders isn't set up yet. Run supabase/migrations/051_one-bill-per-table.sql in the Supabase SQL Editor."
      : "Editing payments isn't set up yet. Run supabase/migrations/044_payment-edits.sql in the Supabase SQL Editor.");
    throw new AdminRequestError(explainSupabaseError(error));
  }
}
