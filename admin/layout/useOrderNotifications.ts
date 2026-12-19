/* The new orders behind the bell (AdminNotifications.tsx) and the red number on "Live orders" in the sidebar: orders
   nobody on the staff has opened yet. Both use this one list, so they always show the same number.
   Checked every 10 seconds while the admin is on screen: the list is loaded again only if something changed
   (adminLiveChanges.ts). It is loaded straight away when an order is opened, cleared or cancelled.
   Clearing a notification marks its order seen for everybody (025_order-seen.sql); the order stays in Live orders. */
import { useCallback, useEffect, useRef, useState } from "react";
import { createChangeCheck, readChangeNumber } from "../supabase/adminLiveChanges";
import { problemMessage } from "../supabase/adminSupabaseRequests";
import { CLEARED_FROM_BELL, ORDERS_SEEN_EVENT, markOrderSeen, markOrdersSeenUpTo, readNewOrders, type LiveOrder } from "../live-orders/useLiveOrders";

const ASK_EVERY_MS = 10_000;

export type OrderNotifications = {
  status: "loading" | "problem" | "ready";
  problem: string;
  orders: LiveOrder[]; // newest first; the newest 50 when there are more
  count: number;       // all of them
  clearOne: (order: LiveOrder) => Promise<void>; // both throw if it couldn't be saved; the list is put right by itself
  clearAll: () => Promise<void>;
};

export function useOrderNotifications(isOn: boolean): OrderNotifications {
  const [state, setState] = useState<Pick<OrderNotifications, "status" | "problem" | "orders" | "count">>({ status: "loading", problem: "", orders: [], count: 0 });
  // an answer asked for before a clearing finished would bring the cleared orders back for a moment: it is thrown away
  const round = useRef(0), clearing = useRef(0);

  const [changeCheck] = useState(createChangeCheck);

  const ask = useCallback(async (evenIfUnchanged: boolean) => {
    if (clearing.current > 0) return;
    const number = await readChangeNumber();
    if (clearing.current > 0) return; // a clearing began meanwhile: the list is read again when it's done
    if (!evenIfUnchanged && changeCheck.isUpToDate(number)) {
      setState((current) => ({ ...current })); // same list, drawn again: its "5 min ago" keeps moving
      return;
    }
    const asked = ++round.current, readAt = Date.now();
    try {
      const { orders, count } = await readNewOrders();
      if (asked !== round.current) return;
      changeCheck.loaded(number, readAt);
      setState({ status: "ready", problem: "", orders, count });
    } catch (problem) {
      if (asked !== round.current) return;
      changeCheck.failed();
      // a Wi-Fi blip keeps the last list
      setState((current) => (current.status === "ready" ? current : { ...current, status: "problem", problem: problemMessage(problem) }));
    }
  }, [changeCheck]);

  useEffect(() => {
    if (!isOn) return;
    const askIfVisible = () => { if (document.visibilityState === "visible") void ask(false); };
    const askNow = () => { if (document.visibilityState === "visible") void ask(true); };
    askNow();
    const timer = window.setInterval(askIfVisible, ASK_EVERY_MS);
    document.addEventListener("visibilitychange", askIfVisible);
    window.addEventListener(ORDERS_SEEN_EVENT, askNow);
    return () => {
      round.current++;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", askIfVisible);
      window.removeEventListener(ORDERS_SEEN_EVENT, askNow);
    };
  }, [isOn, ask]);

  /* takes them off the list at once, then saves; either way the list is read again afterwards */
  const clear = useCallback(async (hide: (orders: LiveOrder[], count: number) => { orders: LiveOrder[]; count: number }, save: () => Promise<void>) => {
    clearing.current++;
    round.current++;
    setState((current) => ({ ...current, ...hide(current.orders, current.count) }));
    try {
      await save();
    } finally {
      clearing.current--;
      window.dispatchEvent(new CustomEvent(ORDERS_SEEN_EVENT, { detail: CLEARED_FROM_BELL })); // Live orders follows too
    }
  }, []);

  const clearOne = useCallback((order: LiveOrder) => clear(
    (orders, count) => {
      const left = orders.filter((other) => other.id !== order.id);
      return { orders: left, count: Math.max(left.length, count - (orders.length - left.length)) };
    },
    () => markOrderSeen(order),
  ), [clear]);

  // up to the newest one on the list: an order that comes in at this very moment isn't cleared unread
  const newestAt = state.orders[0]?.placedAt;
  const clearAll = useCallback(async () => {
    if (newestAt === undefined) return;
    await clear(() => ({ orders: [], count: 0 }), () => markOrdersSeenUpTo(newestAt));
  }, [clear, newestAt]);

  return { ...state, clearOne, clearAll };
}
