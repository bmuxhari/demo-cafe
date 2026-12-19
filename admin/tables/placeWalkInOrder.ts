/* Walk-in orders (Tables > New order): the menu as customers see it, and placing the order through the ordering server
   (server/api.js, POST /api/staff-order, 046_walk-in-orders.sql). The server prices it from the menu, the same way as a
   QR order, and the KOT and BOT print by themselves. The admin sends its own Supabase login, so the server can check
   that an owner, manager or cashier is asking. */
import { applyMenu } from "../../menu-data.js";
import { AdminRequestError, needAdminSupabase } from "../supabase/adminSupabaseRequests";

const NOT_ON_SERVER = "New order needs the latest server. Publish the site again (Vercel), then reload this page.";

/* the live menu (prices, add-ons, stock, today's specials) into menu-data.js, once per pop-up */
export async function loadWalkInMenu(): Promise<void> {
  let response: Response;
  try { response = await fetch("/api/menu"); } catch { throw new AdminRequestError("We can't reach the server. Check your internet and try again."); }
  const answer = await response.json().catch(() => ({}));
  if (!response.ok || !applyMenu(answer.menu)) throw new AdminRequestError(answer.error || "We couldn't load the menu. Please try again.");
}

export type WalkInOrder = {
  takeaway: boolean; table: number | null; addToTable: boolean;
  name: string; phone: string; people: number | null;
  items: { id: string; qty: number }[];
  discountPercent: number;
  key: string; // the same tap sent twice places one order
};
export type PlacedOrder = { id: string; number: number; kotNumber: number; table: number; total: number };

export async function placeWalkInOrder(order: WalkInOrder): Promise<PlacedOrder> {
  const { data } = await needAdminSupabase().auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new AdminRequestError("Please log in again.");
  let response: Response;
  try {
    response = await fetch("/api/staff-order", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(order),
    });
  } catch {
    throw new AdminRequestError("We can't reach the server. Check your internet and try again.");
  }
  const answer = await response.json().catch(() => ({}));
  if (response.status === 404) throw new AdminRequestError(NOT_ON_SERVER);
  if (!response.ok) throw new AdminRequestError(answer.error || "That didn't work. Please try again.");
  return answer.order as PlacedOrder;
}
