/* Real complaints and refunds (order_complaints, 024_staff-settings-refunds.sql). The owner, a manager or a cashier
   writes a complaint down against a paid order; only the owner refunds it (amount and how it was paid back) or
   closes it without a refund. Each step goes through a database function that checks who is asking and that a
   refund is never more than what is left of the bill. Sales stay as billed; Reports shows refunds on their own. */
import { adminReadAll, AdminRequestError, explainSupabaseError, needAdminSupabase } from "../supabase/adminSupabaseRequests";
import { ORDER_COLUMNS } from "../live-orders/useLiveOrders";
import { toBill } from "../payments/usePaymentsData";
import type { HistoryOrder, PaymentMethod } from "../sample-data/sampleCafeHistory";

export const COMPLAINT_REASONS = ["Item ran out", "Wrong item", "Food quality", "Waited too long", "Charged twice", "Other"] as const;
export type ComplaintReason = (typeof COMPLAINT_REASONS)[number];
export type ComplaintStatus = "open" | "refunded" | "closed";
export type Complaint = {
  id: string; order: HistoryOrder; reason: ComplaintReason; note: string; amountAsked: number;
  status: ComplaintStatus; refundedAmount: number; refundMethod: PaymentMethod | null; closeNote: string | null;
  createdAt: number; createdBy: string | null; resolvedAt: number | null; resolvedBy: string | null;
};

const NOT_SET_UP = "Refunds & complaints isn't set up yet. Run supabase/migrations/024_staff-settings-refunds.sql in the Supabase SQL Editor.";
const PROBLEMS: Record<string, string> = {
  not_allowed: "Your login can't do this. Only the owner gives refunds and closes complaints.",
  order_not_found: "No order with this number.",
  order_cancelled: "This order was cancelled, so there's nothing to refund.",
  order_not_paid: "This order isn't paid yet. Fix the bill instead of refunding.",
  amount_too_big: "That's more than what's left of this bill.",
  already_resolved: "Someone already sorted this complaint out.",
  complaint_not_found: "That complaint isn't there any more.",
  note_needed: "Write how it was sorted out.",
};

type ComplaintRow = {
  id: string; reason: ComplaintReason; note: string; amount_asked: number; status: ComplaintStatus;
  refunded_amount: number; refund_method: PaymentMethod | null; close_note: string | null;
  created_at: string; created_by_name: string | null; resolved_at: string | null; resolved_by_name: string | null;
  orders: Parameters<typeof toBill>[0];
};

export async function readComplaints(): Promise<Complaint[]> {
  const supabase = needAdminSupabase();
  try {
    const rows = await adminReadAll<ComplaintRow>((from, to) =>
      supabase.from("order_complaints").select(`*, orders(${ORDER_COLUMNS}, paid_at, payment_method)`)
        .order("created_at", { ascending: false }).order("id").range(from, to)
        .overrideTypes<ComplaintRow[], { merge: false }>());
    return rows.map((row) => ({
      id: row.id, order: toBill(row.orders), reason: row.reason, note: row.note, amountAsked: row.amount_asked,
      status: row.status, refundedAmount: row.refunded_amount, refundMethod: row.refund_method, closeNote: row.close_note,
      createdAt: Date.parse(row.created_at), createdBy: row.created_by_name,
      resolvedAt: row.resolved_at ? Date.parse(row.resolved_at) : null, resolvedBy: row.resolved_by_name,
    }));
  } catch (problem) {
    const { error } = await supabase.from("order_complaints").select("id").limit(1);
    if (error && /order_complaints/.test(error.message)) throw new AdminRequestError(NOT_SET_UP);
    throw problem;
  }
}

/* The order a complaint is about, by its bill number: no two bills ever have the same one (037_continuous-bill-numbers.sql) */
export async function findOrder(billNumber: number): Promise<HistoryOrder | null> {
  const { data, error } = await needAdminSupabase().from("orders")
    .select(`${ORDER_COLUMNS}, paid_at, payment_method`).eq("running_bill_number", billNumber).not("placed_at", "is", null).limit(1).maybeSingle()
    .overrideTypes<Parameters<typeof toBill>[0] | null, { merge: false }>();
  if (error?.code === "42703") throw new AdminRequestError("Bill numbers aren't set up yet. Run supabase/migrations/037_continuous-bill-numbers.sql in the Supabase SQL Editor.");
  if (error) throw new AdminRequestError(explainSupabaseError(error));
  return data ? toBill(data) : null;
}

/* What is left to give back on an order: its bill less every refund on it so far */
export const refundableLeft = (order: HistoryOrder, complaints: Complaint[]) =>
  order.total - complaints.filter((complaint) => complaint.order.id === order.id).reduce((sum, complaint) => sum + complaint.refundedAmount, 0);

async function callFunction(name: string, args: Record<string, unknown>) {
  const { error } = await needAdminSupabase().rpc(name, args);
  if (!error) return;
  const known = Object.keys(PROBLEMS).find((code) => error.message === code);
  if (known) throw new AdminRequestError(PROBLEMS[known]);
  if (error.code === "PGRST202") throw new AdminRequestError(NOT_SET_UP);
  throw new AdminRequestError(explainSupabaseError(error));
}

export const addComplaint = (orderId: string, reason: ComplaintReason, note: string, amountAsked: number) =>
  callFunction("add_complaint", { p_order_id: orderId, p_reason: reason, p_note: note, p_amount_asked: amountAsked });
export const refundComplaint = (complaintId: string, amount: number, method: PaymentMethod) =>
  callFunction("refund_complaint", { p_complaint_id: complaintId, p_amount: amount, p_method: method });
export const closeComplaint = (complaintId: string, note: string) =>
  callFunction("close_complaint", { p_complaint_id: complaintId, p_note: note });

/* Refunds given between two moments, for Reports (by when the money was given back).
   null before 024 is run, or for a login that can't see complaints: Reports then leaves the refunds card out. */
export type RefundGiven = { amount: number; method: PaymentMethod; at: number };
export async function readRefundsBetween(from: number, to: number): Promise<RefundGiven[] | null> {
  try {
    const rows = await adminReadAll<{ refunded_amount: number; refund_method: PaymentMethod; resolved_at: string }>((start, end) =>
      needAdminSupabase().from("order_complaints").select("refunded_amount, refund_method, resolved_at")
        .eq("status", "refunded").gte("resolved_at", new Date(from).toISOString()).lt("resolved_at", new Date(to).toISOString())
        .order("id").range(start, end));
    return rows.map((row) => ({ amount: row.refunded_amount, method: row.refund_method, at: Date.parse(row.resolved_at) }));
  } catch {
    return null;
  }
}
