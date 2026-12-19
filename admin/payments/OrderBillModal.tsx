/* The bill for one order, or for a table's orders together (one bill number, groupBills): items (each tagged BOT or KOT, where it is made), discount, total, how it was paid and any refund. Used on Payments and Refunds.
   On Payments, staff who may (onServiceCharge is given) take the service charge off an unpaid bill or put it back. */
import { AdminModal } from "../components/AdminModal";
import { AdminButton } from "../components/AdminButton";
import { dayAndTime, rupees, type HistoryOrder } from "../sample-data/sampleCafeHistory";
import { rewardText } from "../live-orders/useLiveOrders";
import { stationOf, ticketName, useStationOf } from "../live-orders/orderStations";
import { StationTag } from "../components/StationTag";
import styles from "./PaymentsPage.module.css";
import { tableLabel } from "../tables/tableLabel";

export function OrderBillModal({ order, onClose, onServiceCharge, isSaving = false }: {
  order: HistoryOrder; onClose: () => void; onServiceCharge?: (isOn: boolean) => void; isSaving?: boolean;
}) {
  useStationOf(); // the BOT and KOT tags: draws again once the menu sections are read
  const food = order.subtotal - (order.drinkOff ?? 0) - (order.dessertOff ?? 0) - order.discount;
  const hasCharge = (order.serviceCharge ?? 0) > 0;
  // off, not missing: bills from before GST have no charges at all, and under ₹10 the service charge rounds to nothing
  const isChargeOff = !hasCharge && food >= 10 && ((order.cgst ?? 0) > 0 || food < 20);
  const canChange = onServiceCharge && order.paymentStatus === "waiting" && (hasCharge || isChargeOff);
  return (
    <AdminModal
      title={`Bill No ${order.number}`}
      subtitle={`${order.kotNumbers ? `${ticketName(order.items)} #${order.kotNumbers.join(", #")} · ${order.orders?.length} orders · ` : order.kotNumber ? `${ticketName(order.items)} #${order.kotNumber} · ` : ""}${tableLabel(order.table)} · ${order.customerName} · ${dayAndTime(order.placedAt)}`}
      onClose={onClose}
      footer={<AdminButton variant="secondary" onClick={onClose}>Close</AdminButton>}
    >
      <ul className={styles["bill-item-list"]}>
        {order.items.map((item, at) => (
          <li key={`${item.id}-${at}`}>
            <span className={styles["bill-item-name"]}><StationTag station={stationOf(item.id)} />{item.qty} × {item.id.includes("~") ? `+ ${item.name.replace(/ for .*/, "")}` : item.name}</span>
            <span>{item.price === 0 && / \(FREE\)$/.test(item.name) ? "FREE" : rupees(item.price * item.qty)}</span>
          </li>
        ))}
      </ul>
      <dl className={styles["bill-sum-list"]}>
        <div><dt>Items</dt><dd>{rupees(order.subtotal)}</dd></div>
        {(order.drinkOff ?? 0) > 0 && <div><dt>Free drink{order.freeDrinkName ? ` (${order.freeDrinkName})` : ""}</dt><dd>− {rupees(order.drinkOff!)}</dd></div>}
        {(order.dessertOff ?? 0) > 0 && <div><dt>Free dessert{order.freeDessertName ? ` (${order.freeDessertName})` : ""}</dt><dd>− {rupees(order.dessertOff!)}</dd></div>}
        {order.reward && <div><dt>{rewardText(order.reward)}</dt><dd>{order.reward.itemName ? `worth ${rupees(order.reward.off)}` : ""}</dd></div>}
        {order.discount > 0 && <div><dt>{order.reward ? `${order.reward.name} (${order.percent}% off)` : order.usedReward && !order.dessertOff ? `Star reward (${order.percent}% off)` : `Offer (${order.percent}% off)`}</dt><dd>− {rupees(order.discount)}</dd></div>}
        {(hasCharge || canChange) && (
          <div>
            <dt className={styles["bill-charge-name"]}>
              Service charge
              {canChange && (
                <AdminButton variant="secondary" isSmall disabled={isSaving} aria-label={`${hasCharge ? "Remove" : "Add"} the service charge`} onClick={() => onServiceCharge(!hasCharge)}>
                  {isSaving ? "Saving…" : hasCharge ? "Remove" : "Add"}
                </AdminButton>
              )}
            </dt>
            <dd>{hasCharge ? rupees(order.serviceCharge!) : "Removed"}</dd>
          </div>
        )}
        {(order.cgst ?? 0) > 0 && <div><dt>CGST</dt><dd>{rupees(order.cgst!)}</dd></div>}
        {(order.sgst ?? 0) > 0 && <div><dt>SGST</dt><dd>{rupees(order.sgst!)}</dd></div>}
        <div className={styles["bill-total-row"]}><dt>Total</dt><dd>{rupees(order.total)}</dd></div>
        {order.paymentStatus === "cancelled"
          ? <div><dt>Cancelled</dt><dd>{order.cancelledBy ? `by ${order.cancelledBy}` : "Yes"}{order.cancelledAt ? `, ${dayAndTime(order.cancelledAt)}` : ""}</dd></div>
          : <div><dt>Paid</dt><dd>{order.paymentStatus === "waiting" ? "Not yet" : `By ${order.paymentMethod}`}</dd></div>}
        {order.refundedAmount > 0 && <div><dt>Refunded</dt><dd>− {rupees(order.refundedAmount)}</dd></div>}
      </dl>
      {order.paymentStatus === "cancelled" && order.cancelReason && (
        <p className={styles["bill-cancel-note"]}><b>Why it was cancelled:</b> {order.cancelReason}. Not counted as a sale.</p>
      )}
    </AdminModal>
  );
}
