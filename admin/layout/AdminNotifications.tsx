/* The bell's list: every new order, newest first. Tapping one opens it in Live orders; ✕, or a swipe left or right on a
   phone, clears it; "Mark all read" clears them all. Below the list, the switch for alerts on this device. */
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type RefObject } from "react";
import { CircleCheck, X } from "lucide-react";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { problemMessage } from "../supabase/adminSupabaseRequests";
import { askToOpenOrder, type LiveOrder } from "../live-orders/useLiveOrders";
import type { OrderNotifications } from "./useOrderNotifications";
import styles from "./AdminNotifications.module.css";
import { tableLabel } from "../tables/tableLabel";

const SHOWN_ITEMS = 2;       // "+ N more" for the rest
const DRAG_STARTS_AT = 10;   // px sideways before a touch counts as a swipe
const CLEARS_AT = 90;        // px swiped to clear; less springs back
const SLIDE_OUT_MS = 180;
const PANEL_WIDTH = 390;

const rupees = (amount: number) => "₹" + amount.toLocaleString("en-IN");
export function agoText(time: number, now = Date.now()): string {
  const minutes = Math.floor((now - time) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 12 * 60) return `${Math.floor(minutes / 60)} hr ago`;
  return new Date(time).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}
const newOrdersText = (count: number) => `${count} new ${count === 1 ? "order" : "orders"}`;

type AdminNotificationsProps = {
  notifications: OrderNotifications;
  canSeeOrders: boolean; // this person may open Live orders (Roles & permissions)
  alerts: { isOn: boolean; isBusy: boolean; onToggle: () => void };
  anchor: HTMLElement | null; // the bell that was tapped: the box opens under it
  onClose: () => void;
  showToast: (text: string, tone?: "done" | "error") => void;
};

export function AdminNotifications({ notifications, canSeeOrders, alerts, anchor, onClose, showToast }: AdminNotificationsProps) {
  const panel = useRef<HTMLDivElement>(null);
  const position = usePanelPosition(anchor);
  const { status, problem, orders, count } = notifications;

  useCloseOutside(panel, anchor, onClose);
  useEffect(() => { panel.current?.focus({ preventScroll: true }); }, []);

  async function clearOne(order: LiveOrder) {
    panel.current?.focus({ preventScroll: true }); // the button pressed goes away with its row
    try { await notifications.clearOne(order); } catch (error) { showToast(problemMessage(error), "error"); }
  }
  async function clearAll() {
    panel.current?.focus({ preventScroll: true });
    try {
      await notifications.clearAll();
      showToast("All notifications cleared");
    } catch (error) { showToast(problemMessage(error), "error"); }
  }
  function open(order: LiveOrder) {
    onClose();
    askToOpenOrder(order); // Live orders opens it and marks it seen
  }

  return (
    <div ref={panel} id="admin-notifications" className={styles["notifications-panel"]} style={position} role="dialog" aria-label="Notifications" tabIndex={-1}>
      <header className={styles["notifications-header"]}>
        <h2>Notifications</h2>
        {canSeeOrders && count > 0 && (
          <>
            <span className={styles["notifications-count"]} aria-label={newOrdersText(count)}>{count > 99 ? "99+" : count}</span>
            <button type="button" className={styles["mark-all-button"]} onClick={() => void clearAll()}>Mark all read</button>
          </>
        )}
        <button type="button" className={styles["panel-close-button"]} onClick={onClose}>Close</button>
      </header>

      {!canSeeOrders ? <p className={styles["notifications-empty"]}>New orders show here for staff who can open Live orders.</p>
        : status === "loading" ? <p className={styles["notifications-empty"]} role="status">Loading…</p>
        : status === "problem" ? <p className={styles["notifications-empty"]} role="alert">We couldn't load the new orders. {problem}</p>
        : orders.length === 0 ? (
          <p className={styles["notifications-empty"]} role="status">
            <CircleCheck aria-hidden="true" strokeWidth={1.6} />No new orders
          </p>
        ) : (
          <ul className={styles["notification-list"]}>
            {orders.map((order) => <NotificationRow key={order.id} order={order} onOpen={() => open(order)} onClear={() => void clearOne(order)} />)}
            {count > orders.length && <li className={styles["notification-more"]}>+ {count - orders.length} older ones</li>}
          </ul>
        )}

      <footer className={styles["notifications-footer"]}>
        <span><b>Alerts on this device</b><small>A sound and pop-up for every new order, even with the admin closed</small></span>
        <ToggleSwitch isOn={alerts.isOn} label="New-order alerts on this device" onText="On" offText="Off" isDisabled={alerts.isBusy} onChange={alerts.onToggle} />
      </footer>
    </div>
  );
}

function NotificationRow({ order, onOpen, onClear }: { order: LiveOrder; onOpen: () => void; onClear: () => void }) {
  const [shift, setShift] = useState(0);           // how far it has been dragged sideways
  const [isDragging, setIsDragging] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const touch = useRef<{ id: number; x: number; y: number; isSwipe: boolean } | null>(null);
  const wasSwiped = useRef(false); // the tap the browser sends after a swipe must not open the order
  const leaveTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(leaveTimer.current), []);

  function leave(direction: number) {
    if (isLeaving) return;
    setIsLeaving(true);
    setShift(direction * (PANEL_WIDTH + 60));
    const isCalm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    leaveTimer.current = window.setTimeout(onClear, isCalm ? 0 : SLIDE_OUT_MS);
  }
  function onPointerDown(event: PointerEvent<HTMLLIElement>) {
    wasSwiped.current = false;
    if (event.pointerType === "mouse" || !event.isPrimary || isLeaving) return; // a mouse has the ✕
    touch.current = { id: event.pointerId, x: event.clientX, y: event.clientY, isSwipe: false };
  }
  function onPointerMove(event: PointerEvent<HTMLLIElement>) {
    const start = touch.current;
    if (!start || start.id !== event.pointerId) return;
    const across = event.clientX - start.x, down = event.clientY - start.y;
    if (!start.isSwipe) {
      if (Math.abs(across) < DRAG_STARTS_AT || Math.abs(across) < Math.abs(down)) return;
      start.isSwipe = true;
      wasSwiped.current = true;
      setIsDragging(true);
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    setShift(across);
  }
  function onPointerEnd(event: PointerEvent<HTMLLIElement>) {
    const start = touch.current;
    if (!start || start.id !== event.pointerId) return;
    touch.current = null;
    setIsDragging(false);
    if (!start.isSwipe) return;
    const across = event.clientX - start.x;
    if (event.type === "pointerup" && Math.abs(across) >= CLEARS_AT) leave(Math.sign(across));
    else setShift(0);
  }
  function stopTapAfterSwipe(event: MouseEvent) {
    if (!wasSwiped.current) return;
    wasSwiped.current = false;
    event.preventDefault();
    event.stopPropagation();
  }

  const itemsText = order.items.slice(0, SHOWN_ITEMS).map((item) => `${item.qty} × ${item.name}`).join(", ");
  const moreItems = order.items.length - SHOWN_ITEMS;
  return (
    <li
      className={`${styles["notification-row"]} ${shift !== 0 ? styles["notification-row-swiped"] : ""}`}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd} onClickCapture={stopTapAfterSwipe}
    >
      <div
        className={`${styles["notification-card"]} ${isDragging ? "" : styles["notification-card-settling"]}`}
        style={shift ? { transform: `translateX(${shift}px)`, opacity: Math.max(0, 1 - Math.abs(shift) / (PANEL_WIDTH * 1.1)) } : undefined}
      >
        <button type="button" className={styles["notification-open-button"]} onClick={onOpen}>
          <span className={styles["notification-top"]}><b>{tableLabel(order.table)} · Order #{order.number}</b><time dateTime={new Date(order.placedAt).toISOString()}>{agoText(order.placedAt)}</time></span>
          <span className={styles["notification-items"]}><span>{itemsText}</span>{moreItems > 0 && <span className={styles["notification-more-items"]}>{`+ ${moreItems} more`}</span>}</span>
          <span className={styles["notification-who"]}>{order.customerName} · <b>{rupees(order.total)}</b></span>
        </button>
        <button type="button" className={styles["notification-clear-button"]} aria-label={`Clear order #${order.number}`} title="Clear" onClick={() => leave(1)}>
          <X aria-hidden="true" strokeWidth={2} />
        </button>
      </div>
    </li>
  );
}

/* on a computer: under the bell, kept inside the window. On a phone the stylesheet makes it full width instead */
function usePanelPosition(anchor: HTMLElement | null): CSSProperties {
  const [position, setPosition] = useState({ top: 0, right: 16 });
  useEffect(() => {
    if (!anchor) return;
    const place = () => {
      const bell = anchor.getBoundingClientRect(), width = document.documentElement.clientWidth;
      setPosition({ top: bell.bottom + window.scrollY + 8, right: Math.max(8, Math.min(width - bell.right, width - PANEL_WIDTH - 8)) });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor]);
  return { "--panel-top": `${position.top}px`, "--panel-right": `${position.right}px` } as CSSProperties;
}

/* a tap anywhere else, or Esc, closes it; Esc goes back to the bell */
function useCloseOutside(panel: RefObject<HTMLDivElement | null>, anchor: HTMLElement | null, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onPress = (event: globalThis.PointerEvent) => {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !anchor?.contains(target)) close.current();
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") { close.current(); anchor?.focus(); } };
    document.addEventListener("pointerdown", onPress);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onPress); document.removeEventListener("keydown", onKey); };
  }, [panel, anchor]);
}
