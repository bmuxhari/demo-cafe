/* Refunds & complaints, from Supabase: when something goes wrong with a paid order (item ran out, wrong item,
   cold food), the owner, a manager or a cashier writes it down here, and the owner gives money back or closes it
   without a refund. Sales stay as billed; Reports shows the money given back on its own. */
import { useRef, useState } from "react";
import { CircleArrowLeft, CircleCheck, MessageSquareWarning, Plus, ReceiptText, Undo2, XCircle } from "lucide-react";
import { StatCard, StatCardRow } from "../components/StatCard";
import { SectionCard } from "../components/SectionCard";
import { FilterPills } from "../components/FilterPills";
import { DateCalendar, DateSelect, isInDates, useDateFilter, type DateChoice } from "../components/DateFilter";
import { FilterBar, NAME_SORTS, SortSelect, compareNames } from "../components/FilterBar";
import { PillSelect } from "../components/PillSelect";
import { StatusPill } from "../components/StatusPill";
import { DataTable } from "../components/DataTable";
import { RowActionsMenu } from "../components/RowActionsMenu";
import { AdminButton } from "../components/AdminButton";
import { AdminModal, FormField, ModalSection, formInputClass, formTwoColumnClass } from "../components/AdminModal";
import { CustomerName } from "../components/CustomerName";
import { useAdminToast } from "../components/useAdminToast";
import { PageHeaderActions } from "../layout/PageHeaderActions";
import { OrderBillModal } from "../payments/OrderBillModal";
import { dayAndTime, rupees, type HistoryOrder, type PaymentMethod } from "../sample-data/sampleCafeHistory";
import { problemMessage } from "../supabase/adminSupabaseRequests";
import { canWriteComplaints, isOwner, useStaffMember } from "../supabase/useAdminSession";
import { useSupabaseData } from "../supabase/useSupabaseData";
import {
  COMPLAINT_REASONS, addComplaint, closeComplaint, findOrder, readComplaints, refundComplaint, refundableLeft,
  type Complaint, type ComplaintReason, type ComplaintStatus,
} from "./useRefundsData";
import styles from "./RefundsPage.module.css";
import { tableLabel } from "../tables/tableLabel";

type FilterKey = "all" | ComplaintStatus;
const DATE_CHOICES: DateChoice[] = ["all", "today", "yesterday", "last-7-days", "last-30-days", "one-date", "between"];
type SortKey = "newest" | "oldest" | "name-az" | "name-za" | "amount-high" | "amount-low";
const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "newest", label: "Newest first" }, { value: "oldest", label: "Oldest first" }, ...NAME_SORTS,
  { value: "amount-high", label: "Highest amount" }, { value: "amount-low", label: "Lowest amount" },
];
/* the amount in the "Money back" column: given back, or asked for */
const moneyBack = (complaint: Complaint) => (complaint.status === "refunded" ? complaint.refundedAmount : complaint.amountAsked);
const SORT_COMPLAINTS: Record<SortKey, (a: Complaint, b: Complaint) => number> = {
  newest: () => 0, // the latest comes first whenever two complaints are level
  oldest: (a, b) => a.createdAt - b.createdAt,
  "name-az": (a, b) => compareNames(a.order.customerName, b.order.customerName),
  "name-za": (a, b) => compareNames(b.order.customerName, a.order.customerName),
  "amount-high": (a, b) => moneyBack(b) - moneyBack(a),
  "amount-low": (a, b) => moneyBack(a) - moneyBack(b),
};
const STATUS_PILL: Record<ComplaintStatus, { label: string; tone: "orange" | "grey" | "sage" }> = {
  open: { label: "Open", tone: "orange" },
  refunded: { label: "Refunded", tone: "sage" },
  closed: { label: "Closed, no refund", tone: "grey" },
};

export function RefundsPage({ searchText }: { searchText: string }) {
  const { state, reload } = useSupabaseData(readComplaints, 30_000);
  if (state.status === "loading") return <p className={styles["refunds-status-message"]} role="status">Loading complaints…</p>;
  if (state.status === "problem") {
    return (
      <div className={styles["refunds-status-message"]} role="alert">
        <p>We couldn't load the complaints. {state.message}</p>
        <AdminButton variant="secondary" onClick={() => void reload()}>Try again</AdminButton>
      </div>
    );
  }
  return <RefundsBoard complaints={state.data} reload={reload} searchText={searchText} />;
}

function RefundsBoard({ complaints, reload, searchText }: { complaints: Complaint[]; reload: () => Promise<void>; searchText: string }) {
  const me = useStaffMember();
  const canRefund = isOwner(me), canWrite = canWriteComplaints(me);
  const [activeFilter, setActiveFilter] = useState<FilterKey>("open");
  const dateFilter = useDateFilter("all"); // by when the complaint was written down
  const [reasonFilter, setReasonFilter] = useState<"all" | ComplaintReason>("all");
  const [sortKey, setSortKey] = useState<SortKey>("newest");
  const [isNewComplaintOpen, setIsNewComplaintOpen] = useState(false);
  const [complaintToRefund, setComplaintToRefund] = useState<Complaint | null>(null);
  const [complaintToClose, setComplaintToClose] = useState<Complaint | null>(null);
  const [billToShow, setBillToShow] = useState<HistoryOrder | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const { toast, showToast } = useAdminToast();

  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
  const thisMonth = complaints.filter((complaint) => complaint.createdAt >= monthStart);
  const refundedThisMonth = complaints.filter((complaint) => complaint.status === "refunded" && (complaint.resolvedAt ?? 0) >= monthStart);
  const words = searchText.trim().toLowerCase().replace(/^#/, "");
  const inChoices = complaints.filter((complaint) => (reasonFilter === "all" || complaint.reason === reasonFilter)
    && (dateFilter.choice === "all" || isInDates(complaint.createdAt, dateFilter.range)));
  const visibleComplaints = inChoices
    .filter((complaint) => activeFilter === "all" || complaint.status === activeFilter)
    .filter((complaint) => !words || String(complaint.order.number).includes(words) || complaint.order.customerName.toLowerCase().includes(words) || complaint.reason.toLowerCase().includes(words)
      || complaint.note.toLowerCase().includes(words) || `table ${complaint.order.table}` === words || String(complaint.order.table) === words)
    .sort((a, b) => SORT_COMPLAINTS[sortKey](a, b) || b.createdAt - a.createdAt);
  const countOf = (status: ComplaintStatus) => complaints.filter((complaint) => complaint.status === status).length;
  const countHere = (status: ComplaintStatus) => inChoices.filter((complaint) => complaint.status === status).length; // on the status buttons: with the dates and reason picked

  // every change: save, say how it went, then read the list again
  async function run(work: () => Promise<string>, after: () => void) {
    setIsSaving(true);
    try {
      showToast(await work());
      after();
    } catch (problem) {
      showToast(problemMessage(problem), "error");
    } finally {
      setIsSaving(false);
      await reload();
    }
  }

  return (
    <>
      {canWrite && (
        <PageHeaderActions>
          <AdminButton Icon={Plus} onClick={() => setIsNewComplaintOpen(true)}>New complaint</AdminButton>
        </PageHeaderActions>
      )}

      <StatCardRow>
        <StatCard label="Open complaints" value={countOf("open")} Icon={MessageSquareWarning} isHighlighted={countOf("open") > 0} note={countOf("open") ? "Waiting for the owner" : "Nothing waiting"} />
        <StatCard label="Refunded this month" value={rupees(refundedThisMonth.reduce((sum, complaint) => sum + complaint.refundedAmount, 0))} Icon={CircleArrowLeft} note={`${refundedThisMonth.length} ${refundedThisMonth.length === 1 ? "refund" : "refunds"}`} />
        <StatCard label="Closed, no refund" value={complaints.filter((complaint) => complaint.status === "closed" && (complaint.resolvedAt ?? 0) >= monthStart).length} Icon={CircleCheck} note="This month" />
        <StatCard label="Complaints this month" value={thisMonth.length} Icon={Undo2} note={`Most common: ${mostCommonReason(thisMonth) ?? "none"}`} />
      </StatCardRow>

      <SectionCard
        title="Complaints"
        subtitle="Only the owner can give a refund or close a complaint."
        tools={
          <FilterPills
            groupLabel="Show complaints"
            activeKey={activeFilter}
            onChange={setActiveFilter}
            options={[
              { key: "open", label: "Open", count: countHere("open") },
              { key: "refunded", label: "Refunded", count: countHere("refunded") },
              { key: "closed", label: "Closed", count: countHere("closed") },
              { key: "all", label: "All", count: inChoices.length },
            ]}
          />
        }
      >
        <FilterBar
          searchText={searchText}
          isChanged={activeFilter !== "open" || dateFilter.isChanged || reasonFilter !== "all" || sortKey !== "newest"}
          onClear={() => { setActiveFilter("open"); dateFilter.reset(); setReasonFilter("all"); setSortKey("newest"); }}
          note={<>{dateFilter.choice !== "all" && <><b>{dateFilter.range.label}</b> · </>}{visibleComplaints.length} {visibleComplaints.length === 1 ? "complaint" : "complaints"}</>}
        >
          <DateSelect filter={dateFilter} choices={DATE_CHOICES} />
          <PillSelect
            label="Problem"
            value={reasonFilter}
            onChange={setReasonFilter}
            options={[{ value: "all", label: "Any problem" }, ...COMPLAINT_REASONS.map((reason) => ({ value: reason, label: reason }))]}
          />
          <SortSelect value={sortKey} onChange={setSortKey} options={SORT_OPTIONS} />
        </FilterBar>
        <DateCalendar filter={dateFilter} label="Complaints" />
        <DataTable
          caption="Complaints"
          rows={visibleComplaints}
          rowKey={(complaint) => complaint.id}
          isRowHighlighted={(complaint) => complaint.status === "open"}
          emptyMessage={words ? `No complaints match "${searchText.trim()}".` : activeFilter === "open" && countOf("open") === 0 ? "No open complaints. Nice." : "No complaints here. Try other dates or filters."}
          columns={[
            {
              key: "problem", header: "Problem", isMainColumn: true, render: (complaint) => (
                <span className={styles["problem-cell"]}>
                  <b>{complaint.reason}</b>
                  <small>{complaint.note}</small>
                  {complaint.closeNote && <small>Closed: {complaint.closeNote}</small>}
                  <small className={styles["who-note"]}>
                    Written by {complaint.createdBy ?? "staff"}{complaint.resolvedBy ? ` · ${complaint.status === "refunded" ? "refunded" : "closed"} by ${complaint.resolvedBy}` : ""}
                  </small>
                </span>
              ),
            },
            { key: "order", header: "Order", render: (complaint) => <span className={styles["order-cell"]}>#{complaint.order.number} · {tableLabel(complaint.order.table)}<small>{dayAndTime(complaint.createdAt)}</small></span> },
            { key: "customer", header: "Customer", render: (complaint) => <CustomerName name={complaint.order.customerName} isInactive={complaint.order.isInactiveCustomer} /> },
            {
              key: "amount", header: "Money back", render: (complaint) => (
                complaint.status === "refunded"
                  ? <span className={styles["order-cell"]}>{rupees(complaint.refundedAmount)}<small>by {complaint.refundMethod}</small></span>
                  : <span className={styles["order-cell"]}>{rupees(complaint.amountAsked)}<small>asked</small></span>
              ),
            },
            { key: "status", header: "Status", render: (complaint) => <StatusPill tone={STATUS_PILL[complaint.status].tone}>{STATUS_PILL[complaint.status].label}</StatusPill> },
            {
              key: "actions", header: "", render: (complaint) => (
                <RowActionsMenu
                  menuLabel={`Complaint for order #${complaint.order.number} actions`}
                  actions={[
                    { label: "Refund…", Icon: CircleArrowLeft, isHidden: complaint.status !== "open" || !canRefund, onSelect: () => setComplaintToRefund(complaint) },
                    { label: "Close without refund…", Icon: XCircle, isHidden: complaint.status !== "open" || !canRefund, onSelect: () => setComplaintToClose(complaint) },
                    { label: "View order", Icon: ReceiptText, onSelect: () => setBillToShow(complaint.order) },
                  ]}
                />
              ),
            },
          ]}
        />
      </SectionCard>

      {isNewComplaintOpen && (
        <NewComplaintModal
          complaints={complaints} isSaving={isSaving} onClose={() => setIsNewComplaintOpen(false)}
          onSave={(order, reason, note, amount) => void run(async () => {
            await addComplaint(order.id, reason, note, amount);
            return `Complaint for order #${order.number} saved`;
          }, () => { setIsNewComplaintOpen(false); setActiveFilter("open"); })}
        />
      )}
      {complaintToRefund && (
        <RefundModal
          complaint={complaintToRefund} left={refundableLeft(complaintToRefund.order, complaints)} isSaving={isSaving} onClose={() => setComplaintToRefund(null)}
          onRefund={(amount, method) => void run(async () => {
            await refundComplaint(complaintToRefund.id, amount, method);
            return `${rupees(amount)} refunded to ${complaintToRefund.order.customerName} by ${method}`;
          }, () => setComplaintToRefund(null))}
        />
      )}
      {complaintToClose && (
        <CloseComplaintModal
          complaint={complaintToClose} isSaving={isSaving} onClose={() => setComplaintToClose(null)}
          onCloseComplaint={(note) => void run(async () => {
            await closeComplaint(complaintToClose.id, note);
            return `Complaint for order #${complaintToClose.order.number} closed`;
          }, () => setComplaintToClose(null))}
        />
      )}
      {billToShow && <OrderBillModal order={billToShow} onClose={() => setBillToShow(null)} />}
      {toast}
    </>
  );
}

function mostCommonReason(complaints: Complaint[]) {
  const counts = new Map<string, number>();
  for (const complaint of complaints) counts.set(complaint.reason, (counts.get(complaint.reason) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

function NewComplaintModal({ complaints, isSaving, onSave, onClose }: {
  complaints: Complaint[]; isSaving: boolean;
  onSave: (order: HistoryOrder, reason: ComplaintReason, note: string, amount: number) => void; onClose: () => void;
}) {
  const [orderNumberText, setOrderNumberText] = useState("");
  const latestLookUp = useRef(0); // an older, slower answer must not replace a newer one
  const [order, setOrder] = useState<HistoryOrder | null>(null);
  const [isLooking, setIsLooking] = useState(false);
  const [reason, setReason] = useState<ComplaintReason>("Item ran out");
  const [note, setNote] = useState("");
  const [amountText, setAmountText] = useState("");
  const [errors, setErrors] = useState<Partial<Record<"order" | "note" | "amount", string>>>({});
  const left = order ? refundableLeft(order, complaints) : 0;

  // looks the order up as soon as the number is typed
  async function lookUp(text: string) {
    const thisLookUp = ++latestLookUp.current, isLatest = () => thisLookUp === latestLookUp.current;
    setOrderNumberText(text);
    setOrder(null);
    if (!text) { setIsLooking(false); return; }
    setIsLooking(true);
    try {
      const found = await findOrder(Number(text));
      if (!isLatest()) return;
      setOrder(found);
      setErrors((current) => ({ ...current, order: found ? undefined : "No bill with this number." }));
    } catch (problem) {
      if (isLatest()) setErrors((current) => ({ ...current, order: problemMessage(problem) }));
    } finally {
      if (isLatest()) setIsLooking(false);
    }
  }

  function save() {
    const amount = Number(amountText || 0);
    const nextErrors: typeof errors = {};
    if (!orderNumberText.trim()) nextErrors.order = "Enter the bill number.";
    else if (!order) nextErrors.order = isLooking ? "Still looking for this order…" : "No bill with this number.";
    else if (order.paymentStatus === "cancelled") nextErrors.order = "This order was cancelled, so there's nothing to refund.";
    else if (order.paymentStatus === "waiting") nextErrors.order = "This order isn't paid yet. Fix the bill instead of refunding.";
    if (!note.trim()) nextErrors.note = "Write what happened, in a few words.";
    if (order && (!Number.isInteger(amount) || amount < 0 || amount > left)) nextErrors.amount = `Enter up to ${rupees(left)}, or 0 for no money back.`;
    setErrors(nextErrors);
    const firstError = (["order", "note", "amount"] as const).find((field) => nextErrors[field]);
    if (firstError) { document.getElementById(`new-complaint-${firstError}`)?.focus(); return; }
    onSave(order!, reason, note.trim(), amount);
  }

  return (
    <AdminModal
      title="New complaint"
      subtitle="Write it down now. The owner decides on the refund."
      onClose={onClose}
      onSubmit={save}
      footer={<><AdminButton variant="secondary" onClick={onClose}>Cancel</AdminButton><AdminButton type="submit" disabled={isSaving}>{isSaving ? "Saving…" : "Save complaint"}</AdminButton></>}
    >
      <ModalSection number={1} title="Which order">
        <FormField
          label="Bill number" htmlFor="new-complaint-order" error={errors.order}
          hint={isLooking ? "Looking it up…" : order ? `${order.customerName} · ${tableLabel(order.table)} · ${rupees(order.total)} · ${dayAndTime(order.placedAt)}` : "The Bill No on the bill, in Payments and on Live orders, not the KOT number."}
        >
          <input id="new-complaint-order" className={formInputClass} inputMode="numeric" value={orderNumberText} onChange={(event) => void lookUp(event.target.value.replace(/[^\d]/g, ""))} aria-invalid={Boolean(errors.order)} autoComplete="off" />
        </FormField>
      </ModalSection>
      <ModalSection number={2} title="What went wrong">
        <FormField label="Problem" htmlFor="new-complaint-reason">
          <select id="new-complaint-reason" className={formInputClass} value={reason} onChange={(event) => setReason(event.target.value as ComplaintReason)}>
            {COMPLAINT_REASONS.map((option) => <option key={option}>{option}</option>)}
          </select>
        </FormField>
        <FormField label="What happened" htmlFor="new-complaint-note" error={errors.note}>
          <textarea id="new-complaint-note" className={formInputClass} value={note} onChange={(event) => setNote(event.target.value)} maxLength={200} aria-invalid={Boolean(errors.note)} />
        </FormField>
      </ModalSection>
      <ModalSection number={3} title="Money back">
        <FormField label="Amount the customer asks for" htmlFor="new-complaint-amount" error={errors.amount} hint={order ? `Up to ${rupees(left)}. Leave empty for none.` : "Leave empty for none."}>
          <input id="new-complaint-amount" className={formInputClass} inputMode="numeric" value={amountText} onChange={(event) => setAmountText(event.target.value.replace(/[^\d]/g, ""))} aria-invalid={Boolean(errors.amount)} autoComplete="off" />
        </FormField>
      </ModalSection>
    </AdminModal>
  );
}

function RefundModal({ complaint, left, isSaving, onRefund, onClose }: {
  complaint: Complaint; left: number; isSaving: boolean; onRefund: (amount: number, method: PaymentMethod) => void; onClose: () => void;
}) {
  const order = complaint.order;
  const [amountText, setAmountText] = useState(String(Math.min(complaint.amountAsked, left) || ""));
  const [method, setMethod] = useState<PaymentMethod>(order.paymentMethod ?? "UPI");
  const [error, setError] = useState("");

  function confirm() {
    const amount = Number(amountText);
    if (!Number.isInteger(amount) || amount < 1 || amount > left) {
      setError(left > 0 ? `Enter an amount from ₹1 to ${rupees(left)}.` : "This bill has been refunded in full already.");
      document.getElementById("refund-amount")?.focus();
      return;
    }
    onRefund(amount, method);
  }

  return (
    <AdminModal
      title={`Refund order #${order.number}`}
      subtitle={`${order.customerName} · paid ${rupees(order.total)} by ${order.paymentMethod}`}
      onClose={onClose}
      onSubmit={confirm}
      footer={<><AdminButton variant="secondary" onClick={onClose}>Cancel</AdminButton><AdminButton type="submit" variant="danger" disabled={isSaving}>{isSaving ? "Saving…" : `Refund ${amountText ? rupees(Number(amountText)) : ""}`}</AdminButton></>}
    >
      <p className={styles["owner-only-note"]}>Send the money back first, then confirm here. Sales stay as billed; Reports shows this refund on its own.</p>
      <div className={formTwoColumnClass}>
        <FormField label="Amount" htmlFor="refund-amount" error={error} hint={`Up to ${rupees(left)}`}>
          <input id="refund-amount" className={formInputClass} inputMode="numeric" value={amountText} onChange={(event) => setAmountText(event.target.value.replace(/[^\d]/g, ""))} aria-invalid={Boolean(error)} autoComplete="off" />
        </FormField>
        <FormField label="Paid back by" htmlFor="refund-method">
          <select id="refund-method" className={formInputClass} value={method} onChange={(event) => setMethod(event.target.value as PaymentMethod)}>
            <option>UPI</option><option>Cash</option><option>Card</option>
          </select>
        </FormField>
      </div>
    </AdminModal>
  );
}

function CloseComplaintModal({ complaint, isSaving, onCloseComplaint, onClose }: { complaint: Complaint; isSaving: boolean; onCloseComplaint: (note: string) => void; onClose: () => void }) {
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  function confirm() {
    if (!note.trim()) { setError("Write how it was sorted out."); document.getElementById("close-complaint-note")?.focus(); return; }
    onCloseComplaint(note.trim());
  }
  return (
    <AdminModal
      title="Close without refund?"
      subtitle={`Order #${complaint.order.number} · ${complaint.reason}`}
      onClose={onClose}
      onSubmit={confirm}
      footer={<><AdminButton variant="secondary" onClick={onClose}>Cancel</AdminButton><AdminButton type="submit" disabled={isSaving}>{isSaving ? "Saving…" : "Close complaint"}</AdminButton></>}
    >
      <FormField label="How was it sorted out?" htmlFor="close-complaint-note" error={error} hint="For example: remade the dish, customer happy.">
        <textarea id="close-complaint-note" className={formInputClass} value={note} onChange={(event) => setNote(event.target.value)} maxLength={200} aria-invalid={Boolean(error)} />
      </FormField>
    </AdminModal>
  );
}
