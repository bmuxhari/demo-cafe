/* One table's orders, in one big pop-up (admin > Tables > tap a table in use).
   Each order is a card: tap it for its full details, with Cancel and Download / print on top and Paid below.
   A table's orders are one bill with one bill number (051_one-bill-per-table.sql): the cards are only to look at, cancel
   or print, and the whole table pays once, on the table's bill on top, which also shows every order on one printed bill
   (View bill). Takeaway is different: each takeaway order is its own bill, paid on its own card.
   Paying asks how: UPI, Cash, Card, or Split over several (PaymentMethodModal.tsx, 042_split-payments.sql).
   The bill prints on the BOT printer only when staff press "Print on BOT", never by itself on paying. */
import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, Ban, PartyPopper, Plus, Printer, ReceiptText } from "lucide-react";
import { AdminModal } from "../components/AdminModal";
import { AdminButton } from "../components/AdminButton";
import { StatusPill } from "../components/StatusPill";
import { CancelOrderModal } from "../live-orders/CancelOrderModal";
import { cancelOrder, type LiveOrder } from "../live-orders/useLiveOrders";
import { payOrders } from "../payments/usePaymentsData";
import { problemMessage } from "../supabase/adminSupabaseRequests";
import { canCancelOrders, useStaffMember } from "../supabase/useAdminSession";
import { rupees, type PaymentSplit } from "../sample-data/sampleCafeHistory";
import { billAmount, billPaperFor, printTableBill, type BillPaper } from "./printTableBill";
import { printBillOnBot } from "./printBillOnBot";
import { peopleText } from "./tablePeople";
import type { TableSummary } from "./useTablesData";
import { PaymentMethodModal } from "./PaymentMethodModal";
import { isTakeaway, tableLabel } from "./tableLabel";
import { ticketName } from "../live-orders/orderStations";
import styles from "./TableOrdersModal.module.css";

type ShowToast = (message: string, tone?: "error") => void;
const clock = (time: number) => new Date(time).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
const orderCount = (count: number) => `${count} ${count === 1 ? "order" : "orders"}`;
/* the table's bill number: one, or "198, 199" for orders from before 051 */
const numbersOf = (orders: LiveOrder[]) => [...new Set(orders.map((order) => order.number))].join(", ");
const paidText = (payments: PaymentSplit) => Object.entries(payments).map(([method, amount]) => `${method} ${rupees(amount!)}`).join(" + ");

function minutesSince(time: number, now: number) {
  const minutes = Math.max(0, Math.floor((now - time) / 60_000));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function TableOrdersModal({ table, now, onClose, onClearTable, onAddItems, onChanged, showToast }: {
  table: TableSummary;
  now: number;
  onClose: () => void;
  onClearTable: () => void;
  onAddItems?: () => void; // a walk-in order for this table (WalkInOrderModal.tsx); not for takeaways
  onChanged: () => Promise<void>; // reads the tables again after a payment or a cancel
  showToast: ShowToast;
}) {
  // a table's orders are one bill, with one bill number (051_one-bill-per-table.sql); each takeaway order is its own bill
  const isOneBill = !isTakeaway(table.number);
  const [openOrderId, setOpenOrderId] = useState<string | null>(null);
  const [isFullBillOpen, setIsFullBillOpen] = useState(false);
  const [paying, setPaying] = useState<{ orders: LiveOrder[]; title: string } | null>(null);
  const [orderToCancel, setOrderToCancel] = useState<LiveOrder | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const canCancel = canCancelOrders(useStaffMember());

  const orders = [...table.orders].sort((a, b) => a.placedAt - b.placedAt);
  const unpaidOrders = orders.filter((order) => order.paidAt === null);
  const openOrder = orders.find((order) => order.id === openOrderId) ?? null; // always the latest
  // cancelled on another screen while it was open: back to the cards
  useEffect(() => { if (openOrderId !== null && !openOrder) setOpenOrderId(null); }, [openOrderId, openOrder]);

  function print(ordersToPrint: LiveOrder[]) {
    if (!printTableBill(ordersToPrint)) showToast("Your browser blocked the bill window. Allow pop-ups for this site and try again.", "error");
  }
  /* the same bill on the BOT printer in the café (045_bill-prints.sql) */
  const [isSendingToBot, setIsSendingToBot] = useState(false);
  async function printOnBot(ordersToPrint: LiveOrder[]) {
    if (isSendingToBot) return;
    setIsSendingToBot(true);
    try {
      const answer = await printBillOnBot(ordersToPrint.map((order) => order.id));
      showToast(answer.text, answer.isError ? "error" : undefined);
    } finally { setIsSendingToBot(false); }
  }
  const botButton = (ordersToPrint: LiveOrder[], isSmall = false) => (
    <AdminButton variant="secondary" isSmall={isSmall} Icon={Printer} disabled={isSendingToBot} onClick={() => void printOnBot(ordersToPrint)}>{isSendingToBot ? "Sending…" : "Print on BOT"}</AdminButton>
  );

  async function pay(payments: PaymentSplit) {
    if (!paying || isSaving) return;
    setIsSaving(true);
    try {
      const { tableFreed } = await payOrders(paying.orders.map((order) => order.id), payments);
      await onChanged();
      setPaying(null);
      // no bill prints here: press "Print on BOT" for it (it shows PAID once paid)
      showToast(`${paying.title} paid by ${paidText(payments)}${tableFreed && !isTakeaway(table.number) ? `. Table ${table.number} is free for the next guests` : ""}`);
    } catch (problem) {
      showToast(problemMessage(problem), "error");
    } finally {
      setIsSaving(false);
    }
  }

  async function cancel(order: LiveOrder, reason: string) {
    if (isSaving) return;
    setIsSaving(true);
    try {
      const { tableFreed } = await cancelOrder(order, reason);
      await onChanged();
      setOrderToCancel(null);
      setOpenOrderId(null);
      showToast(`Bill No ${order.number} cancelled${tableFreed && !isTakeaway(table.number) ? `. Table ${table.number} is free for the next guests` : ""}`);
    } catch (problem) {
      showToast(problemMessage(problem), "error");
    } finally {
      setIsSaving(false);
    }
  }

  // one pop-up at a time: the payment or the cancel takes the place of the table's
  if (paying) {
    const amount = paying.orders.reduce((total, order) => total + order.total, 0);
    return <PaymentMethodModal title={paying.title} amount={amount} isSaving={isSaving} onPay={(payments) => void pay(payments)} onClose={() => setPaying(null)} />;
  }
  if (orderToCancel) {
    return <CancelOrderModal order={orderToCancel} isSaving={isSaving} onCancelOrder={(reason) => void cancel(orderToCancel, reason)} onClose={() => setOrderToCancel(null)} />;
  }
  if (isFullBillOpen) {
    return (
      <AdminModal
        title={`${tableLabel(table.number)} · full bill`}
        subtitle={`Bill No ${numbersOf(orders)} · ${orderCount(orders.length)} on one bill`}
        onClose={() => setIsFullBillOpen(false)}
        footer={
          <>
            <AdminButton variant="secondary" onClick={() => setIsFullBillOpen(false)}>Back</AdminButton>
            {botButton(orders)}
            <AdminButton Icon={Printer} onClick={() => print(orders)}>Download / print</AdminButton>
          </>
        }
      >
        <TableBillPaper paper={billPaperFor(orders)} />
      </AdminModal>
    );
  }

  const tableTotal = orders.reduce((total, order) => total + order.total, 0);
  const toPay = unpaidOrders.reduce((total, order) => total + order.total, 0);
  const isClearLocked = unpaidOrders.length > 0;
  return (
    <AdminModal
      isWide
      title={tableLabel(table.number)}
      subtitle={`${table.people !== null ? `${peopleText(table.people)} · ` : ""}${isTakeaway(table.number) ? "First one" : "Seated"} ${minutesSince(table.seatedAt!, now)} · ${orderCount(orders.length)} · ${rupees(tableTotal)}`}
      onClose={onClose}
      footer={
        <>
          <AdminButton variant="secondary" onClick={onClose}>Close</AdminButton>
          {onAddItems && <AdminButton variant="secondary" Icon={Plus} onClick={onAddItems}>Add items</AdminButton>}
          <AdminButton
            onClick={onClearTable} disabled={isClearLocked}
            title={isClearLocked ? "Every order must be paid before the table can be cleared" : undefined}
          >{isTakeaway(table.number) ? "Clear takeaway" : "Clear table"}</AdminButton>
        </>
      }
    >
      {openOrder ? (
        <OrderDetails
          order={openOrder} isOneBill={isOneBill} canCancel={canCancel}
          onBack={() => setOpenOrderId(null)}
          onPrint={() => print([openOrder])}
          printOnBot={botButton([openOrder], true)}
          onCancel={() => setOrderToCancel(openOrder)}
          onPay={() => setPaying({ orders: [openOrder], title: `Bill No ${openOrder.number}` })}
        />
      ) : (
        <div className={styles["table-orders"]}>
          <div className={styles["table-pay-mode"]}>
            <p className={styles["table-pay-mode-hint"]}>
              {isOneBill ? "Every order at this table is on one bill, paid together once." : "Each takeaway order is its own bill. Tap an order to pay it."}
              {isClearLocked && ` Clear table unlocks once every order is paid (${unpaidOrders.length} waiting).`}
            </p>
          </div>

          {isOneBill && (
            <section className={styles["table-bill-card"]} aria-label={`${tableLabel(table.number)} bill`}>
              <div className={styles["table-bill-card-actions"]}>
                <AdminButton variant="secondary" isSmall Icon={ReceiptText} onClick={() => setIsFullBillOpen(true)}>View bill</AdminButton>
                <AdminButton variant="secondary" isSmall Icon={Printer} onClick={() => print(orders)}>Download / print</AdminButton>
                {botButton(orders, true)}
              </div>
              <header className={styles["table-bill-card-header"]}>
                <h3>{tableLabel(table.number)} · Bill No {numbersOf(orders)}</h3>
                <StatusPill tone={unpaidOrders.length ? "orange" : "sage"}>{unpaidOrders.length ? "Waiting to pay" : "Paid"}</StatusPill>
              </header>
              <p className={styles["table-bill-card-meta"]}>{orderCount(orders.length)} · {table.guests}</p>
              <dl className={styles["order-sum-list"]}>
                <div><dt>Total</dt><dd>{rupees(tableTotal)}</dd></div>
                {toPay !== tableTotal && <div><dt>Paid already</dt><dd>{rupees(tableTotal - toPay)}</dd></div>}
                <div className={styles["order-sum-total"]}><dt>To pay</dt><dd>{rupees(toPay)}</dd></div>
              </dl>
              {unpaidOrders.length > 0 && (
                <AdminButton className={styles["order-paid-button"]} onClick={() => setPaying({ orders: unpaidOrders, title: `${tableLabel(table.number)} · Bill No ${numbersOf(orders)}` })}>
                  Pay · {rupees(toPay)}
                </AdminButton>
              )}
            </section>
          )}

          <h3 className={styles["table-orders-heading"]}>{isOneBill ? "Orders on this bill" : "Orders"}</h3>
          <div className={styles["order-card-grid"]}>
            {orders.map((order) => (
              <button key={order.id} type="button" className={styles["order-card"]} onClick={() => setOpenOrderId(order.id)} aria-label={`${isOneBill ? `${ticketName(order.items)} #${order.kotNumber}` : `Bill No ${order.number}`}, ${order.customerName}, ${rupees(order.total)}`}>
                <span className={styles["order-card-top"]}>
                  <b>{isOneBill ? `${ticketName(order.items)} #${order.kotNumber}` : `Bill No ${order.number}`}</b>
                  <StatusPill tone={order.paidAt ? "sage" : "orange"}>{order.paidAt ? "Paid" : "Waiting"}</StatusPill>
                </span>
                <span className={styles["order-card-meta"]}>{isOneBill ? `Bill No ${order.number}` : `KOT #${order.kotNumber}`} · {clock(order.placedAt)}</span>
                <span className={styles["order-card-customer"]}>{order.customerName}</span>
                <span className={styles["order-card-bottom"]}>
                  <span>{billPaperFor([order]).itemCount} items</span>
                  <b>{rupees(order.total)}</b>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </AdminModal>
  );
}

/* One order, in full: who, when, every item, the money off, the charges and the total */
function OrderDetails({ order, isOneBill, canCancel, onBack, onPrint, printOnBot, onCancel, onPay }: {
  order: LiveOrder; isOneBill: boolean; canCancel: boolean;
  onBack: () => void; onPrint: () => void; printOnBot: ReactNode; onCancel: () => void; onPay: () => void;
}) {
  const paper = billPaperFor([order]);
  const isPaid = order.paidAt !== null;
  return (
    <div className={styles["order-details"]}>
      <div className={styles["order-details-bar"]}>
        <AdminButton variant="secondary" isSmall Icon={ArrowLeft} onClick={onBack}>All orders</AdminButton>
        <div className={styles["order-details-actions"]}>
          {canCancel && !isPaid && <AdminButton variant="secondary" isSmall Icon={Ban} className={styles["order-cancel-button"]} onClick={onCancel}>Cancel order</AdminButton>}
          <AdminButton variant="secondary" isSmall Icon={Printer} onClick={onPrint}>Download / print</AdminButton>
          {printOnBot}
        </div>
      </div>

      <header className={styles["order-details-header"]}>
        <h3>{isOneBill ? `${ticketName(order.items)} #${order.kotNumber} · Bill No ${order.number}` : `Bill No ${order.number}`}</h3>
        <StatusPill tone={isPaid ? "sage" : "orange"}>{isPaid ? "Paid" : "Waiting to pay"}</StatusPill>
      </header>
      <dl className={styles["order-info-grid"]}>
        <div><dt>KOT</dt><dd>#{order.kotNumber}</dd></div>
        <div><dt>Time</dt><dd>{clock(order.placedAt)}</dd></div>
        <div><dt>Customer</dt><dd>{order.customerName}</dd></div>
        <div><dt>Table</dt><dd>{isTakeaway(order.table) ? "Takeaway" : order.table}</dd></div>
        {order.peopleCount !== null && <div><dt>People</dt><dd>{order.peopleCount}</dd></div>}
      </dl>

      <ul className={styles["order-item-list"]}>
        {paper.rows.map((row, index) => (
          <li key={index} className={`${row.isAddOn ? styles["order-item-add-on"] : ""} ${row.isFree ? styles["order-item-free"] : ""}`}>
            <span>{row.isFree && <PartyPopper aria-hidden="true" strokeWidth={1.9} />}{row.qty} × {row.name}</span>
            <span>{row.isFree ? "Free (reward)" : rupees(row.amount)}</span>
          </li>
        ))}
      </ul>
      <dl className={styles["order-sum-list"]}>
        <div><dt>Subtotal</dt><dd>{rupees(paper.subtotal)}</dd></div>
        {paper.offLines.map((off) => <div key={off.label}><dt>{off.label}</dt><dd>− {rupees(off.amount)}</dd></div>)}
        {paper.serviceCharge > 0 && <div><dt>Service charge 5%</dt><dd>{rupees(paper.serviceCharge)}</dd></div>}
        {paper.cgst > 0 && <div><dt>CGST 2.5%</dt><dd>{rupees(paper.cgst)}</dd></div>}
        {paper.sgst > 0 && <div><dt>SGST 2.5%</dt><dd>{rupees(paper.sgst)}</dd></div>}
        <div className={styles["order-sum-total"]}><dt>Total</dt><dd>{rupees(paper.total)}</dd></div>
      </dl>

      {isPaid ? <p className={styles["order-paid-note"]}>Paid at {clock(order.paidAt!)}</p>
        : isOneBill ? <p className={styles["order-paid-note"]}>This table pays as one bill: use Paid on the table's bill.</p>
        : <AdminButton className={styles["order-paid-button"]} onClick={onPay}>Pay · {rupees(order.total)}</AdminButton>}
    </div>
  );
}

/* The printed till bill on screen: the same lines as the printed one (printTableBill.ts) */
function TableBillPaper({ paper }: { paper: BillPaper }) {
  const line = <span className={styles["bill-line"]} aria-hidden="true" />;
  const doubleLine = <span className={`${styles["bill-line"]} ${styles["bill-line-double"]}`} aria-hidden="true" />;
  return (
    <section className={styles["bill-printer"]} aria-label={`Bill ${paper.billNumbers}`}>
      <div className={styles["bill-paper-shadow"]}>
        <div className={styles["bill-paper"]}>
          {doubleLine}
          <p className={styles["bill-heading"]}>TABLE</p>
          {doubleLine}
          <p className={styles["bill-subheading"]}>BILL</p>
          <p className={styles["bill-detail-row"]}><span>Date: {paper.date}</span><span>Time: {paper.time}</span></p>
          <p className={styles["bill-detail-row"]}><span>Bill No: {paper.billNumbers}</span><span>kot: #{paper.kotNumbers}</span></p>
          <p className={styles["bill-detail-row"]}><span>Customer: {paper.customers}</span></p>
          <p className={styles["bill-table-number"]}>{isTakeaway(paper.table) ? "Takeaway" : `Table No: T${paper.table}`}</p>
          {line}
          <p className={`${styles["bill-item-row"]} ${styles["bill-item-row-header"]}`}><span>Item</span><span>Qty</span><span>Amt</span></p>
          {line}
          {paper.rows.map((row, index) => (
            <p key={index} className={`${styles["bill-item-row"]} ${row.isAddOn ? styles["bill-item-row-add-on"] : ""}`}>
              <span>{row.name}</span><span>{row.qty}</span><span>{row.isFree ? "FREE" : billAmount(row.amount)}</span>
            </p>
          ))}
          <p className={styles["bill-item-count"]}>Items: {paper.itemCount}</p>
          {line}
          <p className={styles["bill-detail-row"]}><span>Subtotal</span><span>{billAmount(paper.subtotal)}</span></p>
          {paper.offLines.map((off) => <p key={off.label} className={styles["bill-detail-row"]}><span>{off.label}</span><span>-{billAmount(off.amount)}</span></p>)}
          {paper.serviceCharge > 0 && <p className={styles["bill-detail-row"]}><span>Service charge 5%</span><span>{billAmount(paper.serviceCharge)}</span></p>}
          {paper.cgst > 0 && <p className={styles["bill-detail-row"]}><span>CGST 2.5%</span><span>{billAmount(paper.cgst)}</span></p>}
          {paper.sgst > 0 && <p className={styles["bill-detail-row"]}><span>SGST 2.5%</span><span>{billAmount(paper.sgst)}</span></p>}
          {doubleLine}
          <p className={`${styles["bill-detail-row"]} ${styles["bill-total-row"]}`}><span>TOTAL</span><span>Rs {billAmount(paper.total)}</span></p>
          {paper.paid > 0 && paper.paid < paper.total && (
            <>
              <p className={styles["bill-detail-row"]}><span>Paid already</span><span>-{billAmount(paper.paid)}</span></p>
              <p className={`${styles["bill-detail-row"]} ${styles["bill-total-row"]}`}><span>TO PAY</span><span>Rs {billAmount(paper.total - paper.paid)}</span></p>
            </>
          )}
          {doubleLine}
        </div>
      </div>
    </section>
  );
}
