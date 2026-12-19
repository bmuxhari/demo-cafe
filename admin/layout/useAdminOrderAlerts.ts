/* "Alerts on this device", at the bottom of the bell's list (AdminNotifications.tsx): a notification on this phone or computer for every new order,
   even when the admin panel is closed. Each device turns it on once; the browser asks for permission first.
   The device is saved in staff_push (supabase/migrations/013_admin-alerts-and-payments.sql) and the ordering
   server sends the alert as each order comes in (server/api.js, pushStaff). */
import { useCallback, useEffect, useState } from "react";
import { AdminRequestError, explainSupabaseError, needAdminSupabase, problemMessage } from "../supabase/adminSupabaseRequests";

export type OrderAlertsState = "checking" | "unsupported" | "off" | "on" | "blocked" | "busy";

const TURNED_ON_KEY = "kaapi-staff-order-alerts"; // this device said yes, so the bell shows "on" after a reload
const NOT_SET_UP = "Order alerts aren't set up yet. Run supabase/migrations/013_admin-alerts-and-payments.sql in the Supabase SQL Editor.";

const canNotify = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration("/");
  return (await registration?.pushManager.getSubscription()) ?? null;
}

/* the browser's push address for this device, made with the ordering server's key */
async function subscribeThisDevice(): Promise<PushSubscription> {
  const config = await fetch("/api/config").then((answer) => answer.json()).catch(() => null) as { pushKey?: string | null } | null;
  if (!config?.pushKey) throw new AdminRequestError("The ordering server can't send alerts yet (its push key is missing).");
  const key = Uint8Array.from(atob(config.pushKey.replace(/-/g, "+").replace(/_/g, "/")), (character) => character.charCodeAt(0));
  const registration = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  const madeWith = subscription ? new Uint8Array(subscription.options.applicationServerKey ?? new ArrayBuffer(0)) : null;
  if (subscription && madeWith!.join() !== key.join()) { await subscription.unsubscribe(); subscription = null; } // made with an old key
  return subscription ?? registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
}

async function saveDevice(subscription: PushSubscription) {
  const { endpoint, keys } = subscription.toJSON();
  const { error } = await needAdminSupabase().from("staff_push")
    .upsert({ endpoint, p256dh: keys?.p256dh, auth: keys?.auth, created_at: new Date().toISOString() }, { onConflict: "endpoint" });
  if (error) throw new AdminRequestError(error.code === "PGRST205" || error.code === "42P01" ? NOT_SET_UP : explainSupabaseError(error));
}

export function useAdminOrderAlerts() {
  const [state, setState] = useState<OrderAlertsState>("checking");

  // On load: on if this device turned it on and still has permission; its saved address is renewed quietly
  useEffect(() => {
    if (!canNotify()) { setState("unsupported"); return; }
    if (Notification.permission === "denied") { setState("blocked"); return; }
    if (Notification.permission !== "granted" || localStorage.getItem(TURNED_ON_KEY) !== "1") { setState("off"); return; }
    setState("on");
    subscribeThisDevice().then(saveDevice).catch(() => {}); // a hiccup here is fixed by the next load
  }, []);

  /* turns alerts on or off for this device; returns a message for the toast */
  const toggle = useCallback(async (): Promise<{ text: string; isError?: boolean }> => {
    if (state === "unsupported") return { text: "This browser can't show notifications. On an iPhone, add the admin panel to the Home Screen first.", isError: true };
    if (state === "on") {
      setState("busy");
      try {
        const subscription = await currentSubscription();
        if (subscription) await needAdminSupabase().from("staff_push").delete().eq("endpoint", subscription.endpoint);
        localStorage.removeItem(TURNED_ON_KEY);
        setState("off");
        return { text: "New-order alerts are off on this device" };
      } catch (problem) {
        setState("on");
        return { text: problemMessage(problem), isError: true };
      }
    }
    setState("busy");
    try {
      const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
      if (permission !== "granted") {
        setState(permission === "denied" ? "blocked" : "off");
        return { text: "Notifications are blocked for this site. Allow them in the browser's site settings, then turn this on again.", isError: true };
      }
      await saveDevice(await subscribeThisDevice());
      localStorage.setItem(TURNED_ON_KEY, "1");
      setState("on");
      return { text: "New-order alerts are on for this device" };
    } catch (problem) {
      setState("off");
      return { text: problem instanceof AdminRequestError ? problem.message : "Alerts couldn't be turned on. Please try again.", isError: true };
    }
  }, [state]);

  return { state, toggle };
}
