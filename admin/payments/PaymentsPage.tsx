/* Payments: every real order's bill on the dates picked (the last 7 days to begin with), waiting to pay, paid or cancelled, with how it was paid.
   Bills are paid on Tables (UPI, Cash, Card or Split); here "Paid by" shows how, and a split bill shows its parts under the amount.
   Print: any staff login prints a bill again on the BOT printer in the café, worked out afresh (so with any change since).
   The owner or a manager can cancel a bill that isn't paid (an emergency), or change how a paid bill was paid (Edit), each with the reason. */
import { useEffect, useState } from "react";
import { Hourglass, IndianRupee, Pencil, Printer, QrCode, ReceiptText, Wallet, XCircle } from "lucide-react";
import { StatCard, StatCardRow } from "../components/StatCard";
import { SectionCard } from "../components/SectionCard";
import { FilterPills } from "../components/FilterPills";
import { PillSelect } from "../components/PillSelect";
import { StatusPill } from "../components/StatusPill";
import { DataTable } from "../components/DataTable";
import { AdminButton } from "../components/AdminButton";
import { CustomerName } from "../components/CustomerName";
import { useAdminToast } from "../components/useAdminToast";
import { dayAndTime, rupees, type HistoryOrder, type PaymentMethod, type PaymentSplit } from "../sample-data/sampleCafeHistory";
import { problemMessage } from "../supabase/adminSupabaseRequests";
import { useSupabaseData } from "../supabase/useSupabaseData";
import { canCancelOrders, canChangeServiceCharge, useStaffMember } from "../supabase/useAdminSession";
import { cancelOrder } from "../live-orders/useLiveOrders";
import { CancelOrderModal } from "../live-orders/CancelOrderModal";
import { DateCalendar, DateSelect, useDateFilter, type DateChoice, type DateFilter } from "../components/DateFilter";
import { FilterBar, NAME_SORTS, SortSelect, compareNames } from "../components/FilterBar";
import { editPayment, groupBills, isSplitBill, liveOrdersOf, paidAmounts, paidByLabel, paidByText, PAY_METHODS, readPaymentsPage, setServiceCharge, type PaymentsData } from "./usePaymentsData";
import { OrderBillModal } from "./OrderBillModal";
import { EditPaymentModal } from "./EditPaymentModal";
import { ticketName, useStationOf } from "../live-orders/orderStations";
import styles from "./PaymentsPage.module.css";
import { tableLabel } from "../tables/tableLabel";
import { printBillOnBot } from "../tables/printBillOnBot";

const DATE_CHOICES: DateChoice[] = ["today", "yesterday", "last-7-days", "last-30-days", "this-month", "last-month", "this-year", "one-date", "between"];
type BillStatus = "waiting" | "paid" | "cancelled";
type StatusFilterKey = "all" | BillStatus; // "all" is paid and yet to pay; cancelled bills have their own filter
type MethodFilterKey = "all" | PaymentMethod;
type SortKey = "waiting-first" | "newest" | "oldest" | "name-az" | "name-za" | "amount-high" | "amount-low";
const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "waiting-first", label: "Yet to pay first" }, { value: "newest", label: "Newest first" }, { value: "oldest", label: "Oldest first" },
  ...NAME_SORTS, { value: "amount-high", label: "Highest amount" }, { value: "amount-low", label: "Lowest amount" },
];
const SORT_BILLS: Record<SortKey, (a: HistoryOrder, b: HistoryOrder) => number> = {
  "waiting-first": (a, b) => (a.paymentStatus === "waiting" ? 0 : 1) - (b.paymentStatus === "waiting" ? 0 : 1),
  newest: () => 0, // the latest comes first whenever two bills are level
  oldest: (a, b) => a.placedAt - b.placedAt,
  "name-az": (a, b) => compareNames(a.customerName, b.customerName),
  "name-za": (a, b) => compareNames(b.customerName, a.customerName),
  "amount-high": (a, b) => b.total - a.total,
  "amount-low": (a, b) => a.total - b.total,
};
const STATUS_PILL: Record<BillStatus, { label: string; tone: "sage" | "orange" | "grey" }> = {
  paid: { label: "Paid", tone: "sage" },
  waiting: { label: "Yet to pay", tone: "orange" },
  cancelled: { label: "Cancelled", tone: "grey" },
};
const PAGE_SIZE = 30;
const REFRESH_EVERY_MS = 15_000; // new orders show up by themselves
/* a bill: one order, or a table's orders together (groupBills, 051_one-bill-per-table.sql) */
const billKey = (bill: HistoryOrder) => `${bill.table}:${bill.number}`;
const kotsOf = (bill: HistoryOrder) => bill.kotNumbers ?? (bill.kotNumber !== undefined ? [bill.kotNumber] : []);
const statusOf = (order: HistoryOrder): BillStatus =>
  order.paymentStatus === "cancelled" ? "cancelled" : order.paymentStatus === "waiting" ? "waiting" : "paid";

export function PaymentsPage({ searchText }: { searchText: string }) {
  const dateFilter = useDateFilter("last-7-days");
  const { range } = dateFilter;
  const { state, reload } = useSupabaseData(() => readPaymentsPage(range), REFRESH_EVERY_MS, { onlyWhenChanged: true });
  const readFor = state.status === "ready" ? state.data.range.key : "";
  // new dates read again; an answer that comes back for older dates is read again too
  useEffect(() => { if (state.status === "ready" && readFor !== range.key) void reload(); }, [range.key, readFor, state.status, reload]);
  if (state.status === "loading") return <p className={styles["payments-status-message"]} role="status">Loading bills…</p>;
  if (state.status === "problem") {
    return (
      <div className={styles["payments-status-message"]} role="alert">
        <p>We couldn't load the bills. {state.message}</p>
        <AdminButton variant="secondary" onClick={() => void reload()}>Try again</AdminButton>
      </div>
    );
  }
  return (
    <PaymentsBoard
      data={state.data} isStale={state.isStale} reload={reload} searchText={searchText}
      dateFilter={dateFilter}
      isLoadingNewDates={readFor !== range.key}
    />
  );
}

export function PaymentsBoard({ data, isStale, reload, searchText, dateFilter, isLoadingNewDates = false }: {
  data: PaymentsData; isStale: boolean; reload: () => Promise<void>; searchText: string;
  dateFilter: DateFilter; isLoadingNewDates?: boolean;
}) {
  // one row per bill: a table's orders share one bill number
  const ordersInPeriod = groupBills(data.bills);
  const olderUnpaid = groupBills(data.olderUnpaid);
  const [statusFilter, setStatusFilter] = useState<StatusFilterKey>("all");
  const [methodFilter, setMethodFilter] = useState<MethodFilterKey>("all");
  const [tableFilter, setTableFilter] = useState("all"); // "all" or a table number
  const [sortKey, setSortKey] = useState<SortKey>("waiting-first");
  const [showsOlderUnpaid, setShowsOlderUnpaid] = useState(false);
  const [shownCount, setShownCount] = useState(PAGE_SIZE);
  const [billToShow, setBillToShow] = useState<HistoryOrder | null>(null);
  const [billToEdit, setBillToEdit] = useState<HistoryOrder | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [billToCancel, setBillToCancel] = useState<HistoryOrder | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);
  const [isSavingCharge, setIsSavingCharge] = useState(false);
  const [printingId, setPrintingId] = useState<string | null>(null); // the bill being sent to the BOT printer
  const staffMember = useStaffMember();
  const canCancel = canCancelOrders(staffMember);
  const canEditPayments = canCancel; // the same people: the owner and managers
  const { toast, showToast } = useAdminToast();
  /* the bill on the BOT printer (045_bill-prints.sql): the print helper works it out from the order as it is now */
  async function printBill(order: HistoryOrder) {
    if (printingId) return;
    setPrintingId(order.id);
    try {
      const answer = await printBillOnBot(liveOrdersOf(order).map((part) => part.id));
      showToast(answer.isError ? answer.text : `Bill #${order.number} will print on the BOT printer in a few seconds`, answer.isError ? "error" : undefined);
    } catch (problem) {
      showToast(problemMessage(problem), "error");
    } finally { setPrintingId(null); }
  }
  useStationOf(); // "BOT #" or "KOT #" on each bill: draws again once the menu sections are read

  // the open bill as it is now, so it follows a change made here or by someone else
  const openBill = billToShow && ([...ordersInPeriod, ...olderUnpaid].find((order) => billKey(order) === billKey(billToShow)) ?? billToShow);

  async function changeServiceCharge(order: HistoryOrder, isOn: boolean) {
    setIsSavingCharge(true);
    try {
      const { total } = await setServiceCharge(order, isOn);
      showToast(`Service charge ${isOn ? "added to" : "removed from"} order #${order.number}. The total is now ${rupees(total)}`);
    } catch (problem) {
      showToast(problemMessage(problem), "error");
    }
    await reload(); // after a problem too: someone may have marked it paid
    setIsSavingCharge(false);
  }

  async function saveCancel(order: HistoryOrder, reason: string) {
    setIsCancelling(true);
    try {
      const { tableFreed } = await cancelOrder(order, reason);
      showToast(`Order #${order.number} cancelled${tableFreed && order.table !== 0 ? `. Table ${order.table} is free again` : ""}`);
      setBillToCancel(null);
      await reload();
    } catch (problem) {
      showToast(problemMessage(problem), "error");
      await reload();
    } finally {
      setIsCancelling(false);
    }
  }

  const words = searchText.trim().toLowerCase().replace(/^#/, "");
  // All: paid and yet to pay. Unpaid bills from before these dates join in when asked for ("Show them").
  const withOlder = showsOlderUnpaid && (statusFilter === "all" || statusFilter === "waiting") ? [...ordersInPeriod, ...olderUnpaid] : ordersInPeriod;
  const matchesChoices = (order: HistoryOrder) => (methodFilter === "all" || (paidAmounts(order)[methodFilter] ?? 0) > 0) && (tableFilter === "all" || String(order.table) === tableFilter);
  const visibleOrders = withOlder
    .filter(matchesChoices)
    .filter((order) => (statusFilter === "all" ? statusOf(order) !== "cancelled" : statusOf(order) === statusFilter))
    .filter((order) => !words || String(order.number).includes(words) || kotsOf(order).some((kot) => `kot ${kot}` === words.replace(/^[kb]ot\s*#?\s*/, "kot ")) || order.customerName.toLowerCase().includes(words) || tableLabel(order.table).toLowerCase() === words || `table ${order.table}` === words || String(order.table) === words)
    .sort((a, b) => SORT_BILLS[sortKey](a, b) || b.placedAt - a.placedAt);
  // the tables with bills here, and the one picked even when these dates have none for it
  const tableOptions = [...new Set([...[...ordersInPeriod, ...olderUnpaid].map((order) => order.table), ...(tableFilter === "all" ? [] : [Number(tableFilter)])])].sort((a, b) => a - b);

  const paidOrders = ordersInPeriod.filter((order) => statusOf(order) === "paid");
  const collected = paidOrders.reduce((sum, order) => sum + order.total, 0);
  const waiting = ordersInPeriod.filter((order) => statusOf(order) === "waiting");
  const paidBy = (method: PaymentMethod) => paidOrders.reduce((sum, order) => sum + (paidAmounts(order)[method] ?? 0), 0); // a split bill counts under each of its methods
  const upiShare = collected ? Math.round((paidBy("UPI") / collected) * 100) : 0;
  // on the status buttons: the bills that fit the payment method and table picked
  const countOf = (status: BillStatus) => ordersInPeriod.filter((order) => statusOf(order) === status && matchesChoices(order)).length;
  const hasCancelled = ordersInPeriod.some((order) => statusOf(order) === "cancelled") || statusFilter === "cancelled";

  async function saveEdit(order: HistoryOrder, payments: PaymentSplit, reason: string) {
    setIsSavingEdit(true);
    try {
      await editPayment(order, payments, reason);
      const parts = PAY_METHODS.filter((method) => payments[method]);
      showToast(`Bill #${order.number} is now paid by ${parts.length > 1 ? parts.map((method) => `${method} ${rupees(payments[method]!)}`).join(" + ") : parts[0]}`);
      setBillToEdit(null);
      await reload();
    } catch (problem) {
      showToast(problemMessage(problem), "error");
      await reload(); // someone may have changed it already
    } finally {
      setIsSavingEdit(false);
    }
  }
  // another filter, dates or sorting starts from the first page of bills again
  useEffect(() => setShownCount(PAGE_SIZE), [dateFilter.range.key, statusFilter, methodFilter, tableFilter, sortKey, showsOlderUnpaid, searchText]);

  return (
    <>
      <StatCardRow>
        <StatCard label="Collected" value={rupees(collected)} Icon={IndianRupee} note={`${paidOrders.length} paid ${paidOrders.length === 1 ? "bill" : "bills"}`} />
        <StatCard label="Waiting to pay" value={waiting.length} Icon={Hourglass} isHighlighted={waiting.length > 0} note={waiting.length ? `${rupees(waiting.reduce((sum, order) => sum + order.total, 0))} to collect` : "Nothing to collect"} />
        <StatCard label="Paid by UPI" value={`${upiShare}%`} Icon={QrCode} note={`Cash ${rupees(paidBy("Cash"))} · Card ${rupees(paidBy("Card"))}`} />
        <StatCard label="Average bill" value={rupees(paidOrders.length ? Math.round(collected / paidOrders.length) : 0)} Icon={Wallet} note={<a href="#/refunds" className={styles["stat-card-link"]}>See refunds & complaints</a>} />
      </StatCardRow>

      {isStale && <p className={styles["payments-stale-note"]} role="status">We can't reach the server right now, so the bills may be out of date. They will catch up by themselves.</p>}

      <SectionCard
        title="Bills"
        subtitle="Bills yet to pay come first unless you sort another way. When every order on a table is paid, the table is free for the next guests."
        tools={
          <FilterPills
            groupLabel="Show bills"
            activeKey={statusFilter}
            onChange={setStatusFilter}
            options={[
              { key: "all", label: "All", count: countOf("waiting") + countOf("paid") },
              { key: "waiting", label: "Yet to pay", count: countOf("waiting") },
              { key: "paid", label: "Paid", count: countOf("paid") },
              ...(hasCancelled ? [{ key: "cancelled" as const, label: "Cancelled", count: countOf("cancelled") }] : []),
            ]}
          />
        }
      >
        <FilterBar
          searchText={searchText}
          isChanged={dateFilter.isChanged || statusFilter !== "all" || methodFilter !== "all" || tableFilter !== "all" || sortKey !== "waiting-first"}
          onClear={() => { dateFilter.reset(); setStatusFilter("all"); setMethodFilter("all"); setTableFilter("all"); setSortKey("waiting-first"); }}
          note={isLoadingNewDates ? "Loading…" : <><b>{dateFilter.range.label}</b> · {visibleOrders.length} {visibleOrders.length === 1 ? "bill" : "bills"}</>}
        >
          <DateSelect filter={dateFilter} choices={DATE_CHOICES} />
          <PillSelect
            label="Paid by"
            value={methodFilter}
            onChange={setMethodFilter}
            options={[{ value: "all", label: "Any payment" }, ...PAY_METHODS.map((method) => ({ value: method, label: `Paid by ${method === "UPI" ? method : method.toLowerCase()}` }))]}
          />
          <PillSelect
            label="Table"
            value={tableFilter}
            onChange={setTableFilter}
            options={[{ value: "all", label: "All tables" }, ...tableOptions.map((number) => ({ value: String(number), label: tableLabel(number) }))]}
          />
          <SortSelect value={sortKey} onChange={setSortKey} options={SORT_OPTIONS} />
        </FilterBar>
        <DateCalendar filter={dateFilter} label="Bills" />
        {olderUnpaid.length > 0 && statusFilter !== "paid" && statusFilter !== "cancelled" && (
          <p className={styles["older-unpaid-note"]} role="status">
            <Hourglass size={16} aria-hidden="true" />
            {showsOlderUnpaid
              ? <>Also showing {olderUnpaid.length} unpaid {olderUnpaid.length === 1 ? "bill" : "bills"} from before these dates.</>
              : <><b>{olderUnpaid.length} unpaid {olderUnpaid.length === 1 ? "bill" : "bills"}</b> from before these dates ({rupees(olderUnpaid.reduce((sum, order) => sum + order.total, 0))} to collect).</>}
            <button type="button" className={styles["older-unpaid-toggle"]} onClick={() => setShowsOlderUnpaid(!showsOlderUnpaid)}>
              {showsOlderUnpaid ? "Hide them" : "Show them"}
            </button>
          </p>
        )}
        <div className={isLoadingNewDates ? styles["payments-loading"] : undefined}>
        <DataTable
          caption="Bills"
          rows={visibleOrders.slice(0, shownCount)}
          rowKey={billKey}
          isRowHighlighted={(order) => statusOf(order) === "waiting"}
          emptyMessage={words ? `No bills match "${searchText.trim()}".` : "No bills here. Try other dates or filters."}
          columns={[
            { key: "order", header: "Bill", isMainColumn: true, render: (order) => <span className={styles["order-cell"]}><b>#{order.number}</b><small>{ticketName(order.items)} #{kotsOf(order).join(", #")} · {dayAndTime(order.placedAt)}{order.orders ? ` · ${order.orders.length} orders` : ""}</small></span> },
            { key: "table", header: "Table", render: (order) => tableLabel(order.table) },
            { key: "customer", header: "Customer", render: (order) => <CustomerName name={order.customerName} isInactive={order.isInactiveCustomer} /> },
            // UPI, Cash, Card or Split as text; "Edited" when the owner or a manager changed it (the reason on hover and in Edit)
            { key: "method", header: "Paid by", isHiddenOnSmallTablet: true, render: (order) => order.paymentMethod ? (
              <span className={styles["paid-by-cell"]} title={order.paymentEdit ? `Changed: ${order.paymentEdit.reason}` : undefined}>
                {paidByLabel(order)}
                {order.paymentEdit && <small className={styles["paid-by-edited-tag"]}>Edited</small>}
              </span>
            ) : <span className={styles["row-icon-none"]}>—</span> },
            {
              key: "amount", header: "Amount", render: (order) => (
                <span className={styles["amount-cell"]}>
                  <b>{rupees(order.total)}</b>
                  {isSplitBill(order) && <small className={styles["amount-split-text"]}>{paidByText(order)}</small>}
                  {(order.dessertOff ?? 0) > 0 && <small>free dessert</small>}
                  {order.discount > 0 && <small>{order.usedReward && !order.dessertOff ? "star reward" : `${order.percent}% off`}</small>}
                </span>
              ),
            },
            {
              key: "status", header: "Status", render: (order) => (
                <span className={styles["status-cell"]} title={order.cancelReason ? `Cancelled: ${order.cancelReason}` : undefined}>
                  <StatusPill tone={STATUS_PILL[statusOf(order)].tone}>{STATUS_PILL[statusOf(order)].label}</StatusPill>
                  {order.cancelReason && <small>{order.cancelReason}</small>}
                </span>
              ),
            },
            {
              key: "bill", header: "Bill", render: (order) => (
                <AdminButton
                  variant="secondary" isSmall Icon={ReceiptText} className={styles["row-icon-button"]}
                  title={`View bill (order #${order.number})`} aria-label={`View bill, order #${order.number}`}
                  onClick={() => setBillToShow(order)}
                />
              ),
            },
            // any staff login: this bill again on the BOT printer (not a cancelled one)
            {
              key: "print", header: "Print", render: (order: HistoryOrder) => statusOf(order) !== "cancelled" ? (
                <AdminButton
                  variant="secondary" isSmall Icon={Printer} className={styles["row-icon-button"]}
                  title={`Print bill #${order.number} on the BOT printer`} aria-label={`Print bill #${order.number} on the BOT printer`}
                  disabled={printingId !== null} onClick={() => void printBill(order)}
                />
              ) : <span className={styles["row-icon-none"]}>—</span>,
            },
            // owner and managers: cancel a bill that isn't paid yet (an emergency), with the reason
            ...(canCancel ? [{
              // a bill of several orders: cancel one of them from Tables, where each order has its own Cancel
              key: "cancel", header: "Cancel", render: (order: HistoryOrder) => statusOf(order) === "waiting" && liveOrdersOf(order).length > 1 ? (
                <span className={styles["row-icon-none"]} title={`This bill has ${liveOrdersOf(order).length} orders. Cancel one from Tables > ${tableLabel(order.table)}.`}>—</span>
              ) : statusOf(order) === "waiting" ? (
                <AdminButton
                  variant="secondary" isSmall Icon={XCircle} className={`${styles["row-icon-button"]} ${styles["row-cancel-button"]}`}
                  title={`Cancel order #${order.number}`} aria-label={`Cancel order #${order.number}`}
                  disabled={isCancelling} onClick={() => setBillToCancel(order)}
                />
              ) : <span className={styles["row-icon-none"]}>—</span>,
            }] : []),
            // owner and managers: change how a paid bill was paid, with the reason
            ...(canEditPayments ? [{
              key: "edit", header: "Edit", render: (order: HistoryOrder) => statusOf(order) === "paid" ? (
                <AdminButton
                  variant="secondary" isSmall Icon={Pencil} className={styles["row-icon-button"]}
                  title={`Edit payment (bill #${order.number})`} aria-label={`Edit payment, bill #${order.number}`}
                  disabled={isSavingEdit} onClick={() => setBillToEdit(order)}
                />
              ) : <span className={styles["row-icon-none"]}>—</span>,
            }] : []),
          ]}
        />
        {visibleOrders.length > shownCount && (
          <div className={styles["show-more-row"]}>
            <AdminButton variant="secondary" onClick={() => setShownCount(shownCount + PAGE_SIZE)}>
              Show more ({visibleOrders.length - shownCount} left)
            </AdminButton>
          </div>
        )}
        </div>
      </SectionCard>

      {openBill && (
        <OrderBillModal
          order={openBill}
          isSaving={isSavingCharge}
          onServiceCharge={canChangeServiceCharge(staffMember) ? (isOn) => void changeServiceCharge(openBill, isOn) : undefined}
          onClose={() => setBillToShow(null)}
        />
      )}
      {billToEdit && (
        <EditPaymentModal
          bill={billToEdit}
          isSaving={isSavingEdit}
          onSave={(payments, reason) => void saveEdit(billToEdit, payments, reason)}
          onClose={() => setBillToEdit(null)}
        />
      )}
      {billToCancel && (
        <CancelOrderModal
          order={billToCancel}
          isSaving={isCancelling}
          onCancelOrder={(reason) => void saveCancel(billToCancel, reason)}
          onClose={() => setBillToCancel(null)}
        />
      )}
      {toast}
    </>
  );
}
