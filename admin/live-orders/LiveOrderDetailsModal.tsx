/* The full order, opened by tapping its row on Live orders (which marks it seen): who and where, every item with its
   price under BOT (beverages) or KOT (kitchen), free dessert and drink, wheel treat, discount and total, and Cancel Order for the owner and managers.
   It follows the live list, so it changes as soon as the order does. */
import { Cookie, CupSoda, Gift, XCircle } from "lucide-react";
import { AdminModal } from "../components/AdminModal";
import { AdminButton } from "../components/AdminButton";
import { CustomerName } from "../components/CustomerName";
import { StationTag } from "../components/StationTag";
import { rewardText, type LiveOrder } from "./useLiveOrders";
import { itemsByStation, stationName, ticketName, useStationOf } from "./orderStations";
import { peopleText } from "../tables/tablePeople";
import styles from "./LiveOrdersPage.module.css";
import { tableLabel } from "../tables/tableLabel";

const rupees = (amount: number) => "₹" + amount.toLocaleString("en-IN");
const placedText = (time: number) => new Date(time).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function LiveOrderDetailsModal({ order, isNew, isLocked, canCancel, onCancel, onClose }: {
  order: LiveOrder;
  isNew: boolean;      // still new on screen (the seen mark is being saved)
  isLocked: boolean;   // an order is being cancelled: wait
  canCancel: boolean;  // owner or manager
  onCancel: () => void; onClose: () => void;
}) {
  useStationOf(); // draws again once the menu sections are read
  return (
    <AdminModal
      title={`Bill No ${order.number}`}
      subtitle={`${ticketName(order.items)} #${order.kotNumber} · ${tableLabel(order.table)}${order.peopleCount !== null ? ` · ${peopleText(order.peopleCount)}` : ""} · placed ${placedText(order.placedAt)}`}
      onClose={onClose}
      footer={
        <>
          {canCancel && (
            <button type="button" className={styles["order-cancel-button"]} disabled={isLocked} onClick={onCancel}>
              <XCircle aria-hidden="true" strokeWidth={1.8} />Cancel Order
            </button>
          )}
          <AdminButton onClick={onClose}>Close</AdminButton>
        </>
      }
    >
      <div className={styles["details-head"]}>
        <span className={styles["details-customer"]}><CustomerName name={order.customerName} isInactive={!order.customerId} /></span>
        <span className={`${styles["order-tag"]} ${styles[isNew ? "order-tag-new" : "order-tag-seen"]}`}>{isNew ? "New" : "Seen"}</span>
      </div>

      {/* beverages (BOT, the bar) and food (KOT, the kitchen), each with its own items, as the tickets print */}
      <div className={styles["details-stations"]}>
        {itemsByStation(order.items).map(({ station, items }) => (
          <section key={station} className={styles["details-station"]} aria-label={`${station}: ${stationName(station)}`}>
            <h3 className={styles["details-station-head"]}><StationTag station={station} />{stationName(station)}</h3>
            <ul className={styles["details-station-items"]}>
              {items.map((item, at) => (
                <li key={`${item.id}-${at}`}>
                  <span><b>{item.qty} ×</b> {item.id.includes("~") ? `+ ${item.name.replace(/ for .*/, "")}` : item.name}</span>
                  <span>{item.price === 0 && / \(FREE\)$/.test(item.name) ? "FREE" : rupees(item.price * item.qty)}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      {order.reward && (
        <div className={styles["details-treat"]}>
          <p>
            <Gift aria-hidden="true" strokeWidth={1.8} />
            <b>{rewardText(order.reward)}</b>{order.reward.off > 0 ? ` (worth ${rupees(order.reward.off)})` : ""}
          </p>
        </div>
      )}

      {(order.prize || order.spin) && (
        <div className={styles["details-treat"]}>
          <p>
            <Gift aria-hidden="true" strokeWidth={1.8} />
            {order.prize ? <>Free treat from the wheel: <b>{order.prize}</b></> : "Wheel treat: the customer hasn't spun yet"}
          </p>
        </div>
      )}

      <dl className={styles["details-sum-list"]}>
        <div><dt>Items</dt><dd>{rupees(order.subtotal)}</dd></div>
        {order.dessertOff > 0 && <div><dt><Cookie aria-hidden="true" strokeWidth={1.8} />Free dessert{order.freeDessertName ? ` (${order.freeDessertName})` : ""}</dt><dd>− {rupees(order.dessertOff)}</dd></div>}
        {order.drinkOff > 0 && <div><dt><CupSoda aria-hidden="true" strokeWidth={1.8} />Free drink{order.freeDrinkName ? ` (${order.freeDrinkName})` : ""}</dt><dd>− {rupees(order.drinkOff)}</dd></div>}
        {order.discount > 0 && <div><dt>{order.reward ? `${order.reward.name} (${order.percent}% off)` : order.usedReward && !order.dessertOff ? `Star reward (${order.percent}% off)` : `Offer (${order.percent}% off)`}</dt><dd>− {rupees(order.discount)}</dd></div>}
        {order.serviceCharge > 0 && <div><dt>Service charge</dt><dd>{rupees(order.serviceCharge)}</dd></div>}
        {order.cgst > 0 && <div><dt>CGST</dt><dd>{rupees(order.cgst)}</dd></div>}
        {order.sgst > 0 && <div><dt>SGST</dt><dd>{rupees(order.sgst)}</dd></div>}
        <div className={styles["details-total-row"]}><dt>Total</dt><dd>{rupees(order.total)}</dd></div>
      </dl>
    </AdminModal>
  );
}
