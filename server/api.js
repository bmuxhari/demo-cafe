/* Kaapi ordering API. Plain Node, no framework. See .env.example for the keys.
   Customers, login sessions, orders, the menu and the cafe's rules are kept in Supabase (supabase/migrations).
   Login codes stay in memory. */
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { keysFrom, makeKeys, publicKeyOf, pushHostOk, sendPush } from "./push.js";
import { MENU, findItem, isServedNow, SPECIALS_DAYS, SPECIALS_HOURS, ORDER_NEWS, isTable, MOST_PEOPLE, STARS_NEEDED, STAR_MIN_ORDER, DRINK_MIN_ORDER, WEB_ORDERING, priceNow, priceOrder, CHARGES_ON, chargesOn, applyMenu, REWARDS, FIRST_ORDER, BIG_ORDER, isChoiceOffer, bigOffer, rewardRule, rewardCard, prizeSlots, prizeChoices, firstOffer, landOn } from "../menu-data.js";
import { getSupabase, hasSupabase } from "./supabase-client.js";
import { readMenuFromSupabase } from "./supabase-menu.js";
import { createKitchenKotPrinter } from "./KitchenKotPrinter.js";
import { orderingAreaProblem } from "./ordering-area.js";

const MIN = 60_000, DAY = 24 * 60 * MIN;
const MENU_LIFE = 30_000; // a menu change in Supabase reaches the site within 30 seconds
const AREA_PASS_LIFE = 60 * MIN; // at the café: no new location check for this long
const OTP_LIFE = 5 * MIN, RESEND_WAIT = 30_000, SESSION_LIFE = 30 * DAY;
const FLOW = ["placed", "preparing", "ready", "served"];
/* midnight at the café (India, UTC+5:30), whatever time zone the server runs in (Vercel runs in UTC) */
const IST = 330 * 60_000;
const cafeDayStart = (now = Date.now()) => new Date(Math.floor((now + IST) / 86_400_000) * 86_400_000 - IST);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const sha = (s) => createHash("sha256").update(s).digest("hex");
const same = (a, b) => timingSafeEqual(Buffer.from(sha(String(a))), Buffer.from(sha(String(b))));
const monthNow = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 7);
class Fail extends Error { constructor(status, msg, code) { super(msg); this.status = status; this.code = code; } } // code: for the page to act on, if it needs to

/* ---------- Supabase rows → the same answers the pages have always had ---------- */
const CUSTOMER_COLUMNS = "id, phone, name, stars, drink_stars, stars_month, rewards, drinks";
// every column, so the site keeps working before a migration that adds some has been run (033_gst-and-daily-bills.sql)
const ORDER_COLUMNS = "*, order_items(id, menu_item_id, item_name, unit_price, quantity)";

// stars only count for this month; the next order resets them in the database (place_customer_order).
// stars = dessert stars, rewards = free desserts waiting; drinkStars = beverage stars, drinks = free beverages waiting (034_two-star-cards-again.sql)
const thisMonth = (c) => c.stars_month === monthNow();
const publicUser = (c) => ({
  name: c.name, phone: c.phone,
  stars: thisMonth(c) ? c.stars : 0, rewards: c.rewards,
  drinkStars: thisMonth(c) ? c.drink_stars : 0, drinks: c.drinks,
});
const time = (t) => (t ? Date.parse(t) : undefined);
const publicOrder = (o) => ({
  // number: the bill number, which never starts again; kotNumber: from 1 each day (037_continuous-bill-numbers.sql)
  id: o.id, number: o.running_bill_number ?? o.bill_number ?? o.order_number, kotNumber: o.bill_number ?? o.order_number, table: o.table_number, people: o.people_count ?? null,
  items: [...o.order_items].sort((a, b) => a.id - b.id).map((i) => ({ id: i.menu_item_id, name: i.item_name, price: i.unit_price, qty: i.quantity })),
  subtotal: o.subtotal,
  freeDrink: o.free_drink_id ? { id: o.free_drink_id, name: o.free_drink_name, price: o.drink_off } : null, drinkOff: o.drink_off,
  freeDessert: o.free_dessert_id ? { id: o.free_dessert_id, name: o.free_dessert_name, price: o.dessert_off } : null, dessertOff: o.dessert_off || 0,
  discount: o.discount, percent: o.discount_percent, usedReward: o.used_reward, serviceCharge: o.service_charge, cgst: o.cgst, sgst: o.sgst, total: o.total,
  status: o.status, isPaid: Boolean(o.paid_at), starEarned: o.star_earned, rewardEarned: o.reward_earned,
  drinkStarEarned: o.drink_star_earned, drinkRewardEarned: o.drink_reward_earned, spin: o.has_spin, prize: o.prize,
  createdAt: time(o.created_at), placedAt: time(o.placed_at),
  // the rewards (040_rewards.sql): the reward it earned a star for (rewardReady: that star completed it), and the one it used
  starRule: o.star_rule ?? null, rewardReady: Boolean(o.reward_ready_earned),
  reward: o.reward_rule ? { rule: o.reward_rule, label: o.reward_prize?.label ?? null, kind: o.reward_prize?.kind ?? null, percent: o.reward_prize?.percent ?? null, item: o.reward_prize?.item ?? null, off: o.reward_off ?? 0 } : null,
});
/* one line of the customer's reward history (profile): which reward's month an order counted in, or which reward it used */
const historyLine = (o) => ({
  number: o.running_bill_number ?? o.bill_number ?? o.order_number, placedAt: time(o.placed_at), subtotal: o.subtotal,
  starRule: o.star_rule, windowStart: time(o.star_window_start) ?? null,
  rewardRule: o.reward_rule, rewardLabel: o.reward_prize?.item?.name || o.reward_prize?.label || null, rewardStart: time(o.reward_started_at) ?? null,
});
/* what the customer still has to do in the cart before the order can go (priceOrder's needs) */
const NEEDS = {
  spin: (b) => `Your ${rewardRule(b.needsRule)?.name || "reward"} is ready. Please ${rewardRule(b.needsRule)?.play === "toss" ? "toss the coin" : "spin"} in your cart first, then place your order.`,
  pick: () => "Please choose your free item in your cart first.",
  first: () => `Please choose ${firstOffer()?.percentOff || 10}% off or a spin for your first order.`,
  big: () => `Your order is over ₹${(bigOffer()?.min || 3999).toLocaleString("en-IN")}. Please choose ${bigOffer()?.percentOff || 10}% off or a spin first.`,
};

// clockOnly: just the order clock and its alerts, with no KOT printing (the print helper prints on its own)
export function createApi({ dev = false, clockOnly = false } = {}) {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const env = process.env;
  const allowDemo = dev || env.DEMO_MODE === "true";
  const whatsapp = Boolean(env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_ID && env.WHATSAPP_TEMPLATE);
  // until WhatsApp is set up, the login code is shown on screen (a demo login: anyone could log in as anyone)
  const demoLogin = !whatsapp;
  const pin = env.KITCHEN_PIN || (allowDemo ? "1234" : "");
  if (!hasSupabase()) console.warn("[kaapi] SUPABASE_URL and SUPABASE_SECRET_KEY are missing from .env, so logins and orders won't work.");
  // Kitchen tickets (KOT). This server prints them only when KOT_PRINTER_IP is set (a computer in the café); otherwise the
  // print helper in the café does. The printers themselves are in the admin (Settings > Kitchen printers).
  const kot = clockOnly ? { prints: false, nudge() {}, health: () => ({ ok: true }) } : createKitchenKotPrinter(env);
  /* does the café print KOTs? Then the kitchen screen shows whether each ticket has printed. From the admin's printers
     (035_kot-printers.sql), read again every 30 seconds; before 035 has been run, KOT_PRINTING or KOT_PRINTER_IP in .env says */
  let kotState = { at: 0, on: kot.prints || env.KOT_PRINTING === "on" };
  async function isKotOn() {
    if (Date.now() - kotState.at < 30_000) return kotState.on;
    const [printers, settings] = await Promise.all([db().from("kot_printers").select("id").eq("is_on", true).limit(1), db().from("cafe_settings").select("*").maybeSingle()]);
    const on = !printers.error && !settings.error ? printers.data.length > 0 && settings.data?.kot_printing_on !== false : kotState.on;
    kotState = { at: Date.now(), on };
    return on;
  }

  /* ---------- storage: Supabase ---------- */
  function db() {
    if (!hasSupabase()) throw new Fail(503, "Ordering isn't set up yet. Please ask our staff.");
    return getSupabase();
  }
  // a Supabase answer: its data, or a polite error for the guest (the real one goes to the server log)
  function must({ data, error }, what) {
    if (error) {
      console.error(`[kaapi] Supabase (${what}):`, error.message);
      throw new Fail(503, "We can't reach the café's system right now. Please try again in a minute.");
    }
    return data;
  }
  /* ---------- the menu and rules, from Supabase, kept for MENU_LIFE ---------- */
  let menu = null, menuReadAt = 0, menuReading = null;
  // Makes sure menu-data.js holds the Supabase menu. If Supabase can't be read, the last good copy is kept;
  // with no good copy at all, ordering stops rather than charge prices that may be out of date.
  async function freshMenu() {
    if (menu && Date.now() - menuReadAt < MENU_LIFE) return menu;
    menuReading ||= readMenuFromSupabase(db())
      .then((m) => { if (!applyMenu(m)) throw new Error("the menu is empty"); menu = m; menuReadAt = Date.now(); })
      .catch((e) => {
        console.error("[kaapi] Supabase (read menu):", e.message);
        if (!menu) throw new Fail(503, "We can't load the menu right now. Please try again in a minute.");
      })
      .finally(() => { menuReading = null; });
    await menuReading;
    return menu;
  }

  // one order with its items; "filter" narrows it down, e.g. (q) => q.eq("id", id)
  const findOrder = async (filter, what) => must(await filter(db().from("orders").select(ORDER_COLUMNS)).maybeSingle(), what);

  /* ---------- push: tells a customer how their order is going, even with the site closed ----------
     The site's key is VAPID_PRIVATE_KEY (npm run push-key makes one). Every copy of the server, on Vercel and in the café,
     must use the same key. Without it, a computer in the café keeps its own in data/push-keys.json; on Vercel alerts stay off.
     The browsers that want alerts are kept in Supabase (009_push-and-delete.sql). */
  const keyFile = resolve(env.PUSH_KEYS_FILE || "data/push-keys.json");
  let vapid = null;
  if (env.VAPID_PRIVATE_KEY) vapid = keysFrom(env.VAPID_PRIVATE_KEY);
  else if (existsSync(keyFile)) vapid = JSON.parse(readFileSync(keyFile, "utf8"));
  else if (!env.VERCEL) { vapid = makeKeys(); mkdirSync(dirname(keyFile), { recursive: true }); writeFileSync(keyFile, JSON.stringify(vapid)); }
  else console.warn("[kaapi] VAPID_PRIVATE_KEY is missing, so order alerts are off. Run npm run push-key and add it to Vercel.");
  const pushFrom = env.VAPID_SUBJECT || "mailto:admin@localhost"; // set VAPID_SUBJECT in .env to the café's real email or site
  const photoOf = (o) => { const m = o.items.map((i) => MENU.find((d) => d.id === i.id)).find(Boolean); return m ? (/^https:\/\//.test(m.img) ? m.img : "/images/" + m.img) : undefined; }; // uploaded photos are full links
  async function pushOrder(row) {
    if (!vapid || !row.customer_id || !ORDER_NEWS[row.status] || row.status === "placed") return;
    const subs = must(await db().from("customer_push").select("endpoint, p256dh, auth").eq("customer_id", row.customer_id), "read alerts");
    if (!subs.length) return;
    const o = publicOrder(row), [title, body] = ORDER_NEWS[o.status](o);
    // step: a later step replaces an earlier one on the phone; "cancelled" replaces them all
    const message = { title, body, image: photoOf(o), tag: "order-" + o.id, step: o.status === "cancelled" ? 9 : FLOW.indexOf(o.status), url: "/orders.html#order" };
    for (const sub of subs) {
      const r = await sendPush({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, message, vapid, pushFrom).catch(() => "failed");
      if (r === "gone") await db().from("customer_push").delete().eq("endpoint", sub.endpoint); // the browser unsubscribed
    }
  }

  /* staff alerts: every new order reaches the staff phones and computers that turned alerts on with the bell in the
     admin panel (staff_push, 013_admin-alerts-and-payments.sql). Only active staff are told. */
  let staffAlertsOn = true;
  async function pushStaff(row) {
    if (!vapid || !staffAlertsOn) return;
    const subs = await db().from("staff_push").select("endpoint, user_id, p256dh, auth");
    if (subs.error) {
      if (/staff_push/.test(subs.error.message)) { staffAlertsOn = false; console.warn("[kaapi] Run supabase/migrations/013_admin-alerts-and-payments.sql so staff hear about new orders."); return; }
      return void console.error("[kaapi] Supabase (read staff alerts):", subs.error.message);
    }
    if (!subs.data.length) return;
    const active = must(await db().from("staff_members").select("user_id").eq("is_active", true), "read staff");
    const ids = new Set(active.map((m) => m.user_id));
    const o = publicOrder(row), count = o.items.reduce((n, i) => n + i.qty, 0);
    const message = {
      title: `New order · Table ${o.table}`,
      body: `Bill ${o.number} · KOT #${o.kotNumber} · ${row.customer_name || "Guest"} · ₹${o.total.toLocaleString("en-IN")} · ${count} ${count === 1 ? "item" : "items"}`,
      tag: "staff-order-" + o.id, url: "/admin.html#/live-orders",
    };
    for (const sub of subs.data) {
      if (!ids.has(sub.user_id) || !pushHostOk(sub.endpoint, dev)) continue;
      const r = await sendPush({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, message, vapid, pushFrom).catch(() => "failed");
      if (r === "gone") await db().from("staff_push").delete().eq("endpoint", sub.endpoint); // that browser turned alerts off
    }
  }

  /* Orders no longer move through steps: once placed they stay "placed" (the admin marks them seen, see 025_order-seen.sql).
     The only news a customer still gets is a cancellation by the café; the "preparing"/"ready" lines below stay for old rows.
     notified_status (012_order-news.sql) remembers which step the customer last heard about, so each step is told once,
     however many copies of the server look at the same moment.
     Vercel keeps no server running between requests, so this runs whenever something asks: a customer's page checking their
     order, the kitchen screen, the admin panel straight after moving an order on (POST /api/order-news), and the KOT print
     helper in the café (every 15 seconds). A computer running npm start runs it itself. */
  let lastTick = 0, ticking = null, tracksNews = true;
  async function openOrders() {
    const read = (cols) => db().from("orders").select(ORDER_COLUMNS + ", customer_id" + cols)
      .not("placed_at", "is", null).neq("status", "served").gt("placed_at", new Date(Date.now() - DAY).toISOString());
    if (tracksNews) {
      const r = await read(", notified_status");
      if (!/notified_status/.test(r.error?.message || "")) return must(r, "read open orders");
      tracksNews = false; // 012_order-news.sql hasn't been run yet: staff moves tell the customer straight away instead
      console.warn("[kaapi] Run supabase/migrations/012_order-news.sql so customers hear about steps staff make.");
    }
    return must(await read(""), "read open orders");
  }
  async function catchUp() {
    for (const row of await openOrders()) {
      const status = row.status;
      if (!tracksNews || row.notified_status === status || !["preparing", "ready", "cancelled"].includes(status)) continue;
      // claim this step's news, so only one copy of the server sends it
      const claimed = must(await db().from("orders").update({ notified_status: status }).eq("id", row.id).eq("notified_status", row.notified_status).select("id"), "note order news");
      if (claimed.length) await pushOrder({ ...row, status });
    }
  }
  // now: straight after staff moved an order on, without waiting for the usual 10 seconds between looks
  async function advanceOrders(now = false) {
    if (!hasSupabase()) return;
    if (!now && Date.now() - lastTick < 10_000) return ticking;
    if (ticking) await ticking.catch(() => {});
    lastTick = Date.now();
    ticking = catchUp().catch((e) => { if (!(e instanceof Fail)) console.error("[kaapi] order clock:", e.message); }).finally(() => { ticking = null; });
    return ticking;
  }
  if (!env.VERCEL) setInterval(advanceOrders, 15_000).unref?.();

  /* ---------- rate limits (memory) ---------- */
  const hits = new Map();
  // who is asking, for the limits. On Vercel the connection is gone once the request is read, and Vercel itself
  // sets x-real-ip (a visitor can't fake it there). Elsewhere the header could be faked, so the connection is used.
  const clientIp = (req) => (env.VERCEL && req.headers["x-real-ip"]) || req.socket?.remoteAddress || "unknown";
  function limit(key, max, windowMs, msg) {
    const now = Date.now(), list = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length >= max) throw new Fail(429, msg);
    list.push(now); hits.set(key, list);
    if (hits.size > 5000) hits.clear();
  }

  /* ---------- customers and their logins ---------- */
  // the WhatsApp login code each phone is waiting to type in (login_codes, 008_live-server.sql).
  // It is kept in Supabase, not in memory, because on Vercel each request can reach a different copy of the server.
  const readCode = async (phone) => must(await db().from("login_codes").select("*").eq("phone", phone).maybeSingle(), "read login code");
  const cookieToken = (req) => /(?:^|;\s*)kaapi=([a-f0-9]{64})/.exec(req.headers.cookie || "")?.[1];
  async function currentUser(req) {
    const token = cookieToken(req);
    if (!token) return null;
    const session = must(await db().from("customer_sessions")
      .select(`customers(${CUSTOMER_COLUMNS})`)
      .eq("token_hash", sha(token))
      .gt("expires_at", new Date().toISOString())
      .maybeSingle(), "read login");
    return session?.customers ?? null;
  }
  async function needUser(req) {
    const u = await currentUser(req);
    if (!u) throw new Fail(401, "Please log in again.");
    return u;
  }
  const reloadUser = async (id) => must(await db().from("customers").select(CUSTOMER_COLUMNS).eq("id", id).single(), "read customer");
  /* the customer's rewards (040_rewards.sql): their stars, month and saved toss or spin for each reward, and whether the
     first-order offer is still theirs (no order yet). null before 040 has been run: no rewards then. */
  async function loyaltyOf(id) {
    if (!REWARDS.length) return null;
    const [cards, placed] = await Promise.all([
      db().from("customer_rewards").select("rule_id, stars, is_ready, started_at, ends_at, prize").eq("customer_id", id),
      db().from("orders").select("id").eq("customer_id", id).not("placed_at", "is", null).neq("status", "cancelled").limit(1),
    ]);
    if (/customer_rewards|schema cache/.test(cards.error?.message || "")) return null;
    return {
      cards: Object.fromEntries(must(cards, "read rewards").map((c) => [c.rule_id, { stars: c.stars, ready: c.is_ready, startedAt: time(c.started_at) ?? null, endsAt: time(c.ends_at) ?? null, prize: c.prize }])),
      firstOrder: !must(placed, "read orders").length,
    };
  }
  const userOut = async (u) => ({ ...publicUser(u), loyalty: await loyaltyOf(u.id) });

  /* the items of a cart or order, checked and priced by the server */
  function readItems(body) {
    if (!Array.isArray(body.items) || !body.items.length || body.items.length > MENU.length * 3) throw new Fail(400, "Your order is empty.");
    return [...new Map(body.items.map((i) => [i?.id, i])).values()].map((i) => {
      const special = !isServedNow(i?.id) && MENU.find((d) => d.id === String(i?.id).split("~")[0]); // only served on its days and hours
      if (special) throw new Fail(409, `${special.name} is ${SPECIALS_DAYS.toLowerCase().replace("monday", "Monday").replace("wednesday", "Wednesday")}, ${SPECIALS_HOURS}.`);
      const m = findItem(i?.id), qty = Number(i?.qty);
      const dishes = m?.dish ? Number(body.items.find((x) => x?.id === m.dish)?.qty) || 0 : 20; // no more add-ons than dishes
      if (!m || !Number.isInteger(qty) || qty < 1 || qty > 20 || qty > dishes) throw new Fail(400, "Something in your order has changed. Please check it again.");
      return { id: m.id, name: m.name, price: priceNow(m), qty }; // priceNow: today's special may have money off
    });
  }
  /* the customer's choices in the cart for a reward: the free item picked, and money off or a spin on the first order */
  const readChoice = (body) => ({ pick: typeof body.reward?.pick === "string" ? body.reward.pick.slice(0, 80) : undefined, first: ["percent", "spin"].includes(body.reward?.first) ? body.reward.first : undefined, big: ["percent", "spin"].includes(body.reward?.big) ? body.reward.big : undefined, skip: typeof body.reward?.skip === "string" ? body.reward.skip.slice(0, 20) : undefined });

  async function sendWhatsApp(phone, code) {
    const r = await fetch(`https://graph.facebook.com/${env.WHATSAPP_API_VERSION || "v23.0"}/${env.WHATSAPP_PHONE_ID}/messages`, {
      method: "POST", signal: AbortSignal.timeout(12_000),
      headers: { Authorization: `Bearer ${env.WHATSAPP_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp", to: "91" + phone, type: "template",
        template: {
          name: env.WHATSAPP_TEMPLATE, language: { code: env.WHATSAPP_TEMPLATE_LANG || "en_US" },
          components: [
            { type: "body", parameters: [{ type: "text", text: code }] },
            { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] },
          ],
        },
      }),
    }).catch((e) => ({ ok: false, status: e.name }));
    if (!r.ok) {
      console.error("[kaapi] WhatsApp send failed:", r.status, r.text ? await r.text() : "");
      throw new Fail(502, "We couldn't send the WhatsApp code. Please try again in a minute.");
    }
  }

  const readPhone = (v) => {
    const p = String(v || "").replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, "");
    if (!/^[6-9]\d{9}$/.test(p)) throw new Fail(400, "Enter a valid 10-digit WhatsApp number.");
    return p;
  };

  /* Saves the order, its items, its star and the reward it uses in one step (supabase/migrations/040_rewards.sql).
     The bill comes from priceOrder with the customer's rewards as they are now: a reward ready in this order's range is used
     (its free item goes in at ₹0, or its money off), and the toss or spin must have been done in the cart first.
     The database checks the reward again, so two orders at once can't use one; then the bill is worked out again. */
  async function placeOrder(u, table, items, key, people, choice) {
    let withPeople = people !== null; // 039_people-at-table.sql
    const rewardsOn = REWARDS.length > 0; // 040_rewards.sql has been run
    const save = async () => {
      const bill = priceOrder(items, await userOut(u), Date.now(), choice);
      if (bill.needs) throw new Fail(409, NEEDS[bill.needs](bill), "reward_" + bill.needs);
      return db().rpc("place_customer_order", {
        p_customer_id: u.id, p_table_number: table, p_items: bill.freeLine ? [...items, { id: bill.freeLine.id, name: bill.freeLine.name, price: 0, qty: 1 }] : items, p_request_key: key,
        p_subtotal: bill.subtotal, p_free_drink: null, p_free_dessert: null, p_discount: bill.discount, p_discount_percent: bill.percent, p_used_reward: bill.usedReward,
        p_has_spin: false,
        ...(CHARGES_ON ? { p_service_charge: bill.serviceCharge, p_cgst: bill.cgst, p_sgst: bill.sgst } : {}), // 033_gst-and-daily-bills.sql
        p_drink_min_order: DRINK_MIN_ORDER, p_star_min_order: STAR_MIN_ORDER, p_stars_needed: STARS_NEEDED, p_month: monthNow(),
        ...(withPeople ? { p_people_count: people } : {}),
        ...(rewardsOn ? { p_reward: bill.reward && { rule: bill.reward.rule, prize: { ...bill.reward.prize, item: bill.reward.item, ...(bill.reward.item && bill.percent ? { percent: bill.percent } : {}) }, off: bill.reward.off } } : {}),
      });
    };
    let answer = await save();
    if (withPeople && answer.error?.code === "PGRST202") { withPeople = false; answer = await save(); } // 039 hasn't been run: the order matters more than the number
    // their rewards changed a moment ago (another order, or the month ended): work the bill out again as they are now
    if (/reward_changed|spin_first/.test(answer.error?.message || "")) answer = await save();
    if (/reward_changed|spin_first/.test(answer.error?.message || "")) throw new Fail(409, "Your rewards just changed. Please check your order and place it again.", "reward_changed");
    stockFail(answer);
    return must(answer, "place order");
  }
  // not enough stock left (018_product-stock.sql): nothing was saved; the next menu read shows the new stock
  function stockFail(answer) {
    if (answer.error?.message !== "out_of_stock") return;
    menuReadAt = 0;
    let short = {}; try { short = JSON.parse(answer.error.details || "{}"); } catch {}
    const name = short.name || "Something in your order";
    throw new Fail(409, short.left > 0
      ? `Sorry, only ${short.left} ${name} left. Please lower the quantity and place the order again.`
      : `Sorry, ${name} just went out of stock. Please remove it and place the order again.`);
  }

  /* Website ordering off (admin > Settings, 027_qr-ordering.sql): an order needs the code from its table's QR sticker */
  async function checkTablePass(table, tableKey) {
    const key = String(tableKey || "").slice(0, 40);
    if (!key) throw new Fail(403, "Please scan the QR code on your table to order.");
    const row = must(await db().from("table_qr_keys").select("qr_key").eq("table_number", table).maybeSingle(), "read table code");
    if (!row || !same(row.qr_key, key)) throw new Fail(403, "This QR code isn't working any more. Please scan the QR code on your table, or ask our staff.");
  }

  /* One customer per table: a table is in use from its first order of the day until everyone there has paid (Supabase
     clears it then) or staff clear it, the same rule as admin > Tables (summariseTables). The tables someone else is using,
     so this customer can't order there; a table with one of their own orders today is theirs (u null: every table in use). */
  async function tablesInUseByOthers(u) {
    const [orders, clearings] = await Promise.all([
      db().from("orders").select("table_number, customer_id, placed_at").gte("placed_at", cafeDayStart().toISOString()).neq("status", "cancelled"),
      db().from("table_clearings").select("table_number, cleared_at"),
    ]);
    const clearedAt = Object.fromEntries(must(clearings, "read table clearings").map((row) => [row.table_number, Date.parse(row.cleared_at)]));
    const seated = new Map(); // table -> is this customer one of the people there?
    for (const o of must(orders, "read tables in use")) {
      if (Date.parse(o.placed_at) <= (clearedAt[o.table_number] ?? 0)) continue; // from before the table was last cleared
      seated.set(o.table_number, seated.get(o.table_number) || (Boolean(u) && o.customer_id === u.id));
    }
    return [...seated].filter(([, mine]) => !mine).map(([table]) => table).sort((a, b) => a - b);
  }
  const tableInUseText = (table) => `Table ${table} is already in use. Please choose another table.`;

  /* Ordering only near the café (admin > Settings > Ordering area, 034_ordering-area.sql). The setting is read fresh each
     time, so a change counts at once. The customer's location is checked here and not kept: a customer who is at the café
     gets a pass for AREA_PASS_LIFE, and orders without being asked again until it runs out. The pass is a cookie only this
     server can make, for this login and this area: moving the area or logging in again asks for the location again. */
  const readArea = async () => must(await db().from("cafe_settings").select("*").maybeSingle(), "read ordering area");
  const areaSeal = (until, req, s) => createHmac("sha256", env.SUPABASE_SECRET_KEY)
    .update(["ordering-area", until, cookieToken(req), s.ordering_area_lat, s.ordering_area_lng, s.ordering_area_meters].join("|")).digest("hex");
  const areaCookie = (req) => /(?:^|;\s*)kaapi_area=(\d{13})\.([a-f0-9]{64})/.exec(req.headers.cookie || "");
  // how many milliseconds this customer's pass still has (0 = none)
  function areaPassLeft(req, settings) {
    const [, until, seal] = areaCookie(req) || [], left = Number(until) - Date.now();
    return until && left > 0 && cookieToken(req) && same(seal, areaSeal(until, req, settings)) ? left : 0;
  }
  function needInside(settings, location) {
    const problem = orderingAreaProblem(settings, location);
    if (problem) throw new Fail(403, problem.message, problem.code);
  }

  /* The admin's own Supabase login (sent as "Authorization: Bearer …"), checked here: only an active owner may
     manage staff. Returns the owner's Supabase user. */
  async function needOwner(req) {
    const token = /^Bearer (\S+)$/.exec(req.headers.authorization || "")?.[1];
    if (!token) throw new Fail(401, "Please log in again.");
    const { data, error } = await db().auth.getUser(token);
    if (error || !data?.user) throw new Fail(401, "Please log in again.");
    const me = must(await db().from("staff_members").select("role, is_active").eq("user_id", data.user.id).maybeSingle(), "read staff");
    if (me?.role !== "owner" || !me.is_active) throw new Fail(403, "Only the owner can do this.");
    return data.user;
  }
  /* the same, for walk-in orders: an active owner, manager or cashier (not the kitchen) */
  async function needOrderTaker(req) {
    const token = /^Bearer (\S+)$/.exec(req.headers.authorization || "")?.[1];
    if (!token) throw new Fail(401, "Please log in again.");
    const { data, error } = await db().auth.getUser(token);
    if (error || !data?.user) throw new Fail(401, "Please log in again.");
    const me = must(await db().from("staff_members").select("role, is_active").eq("user_id", data.user.id).maybeSingle(), "read staff");
    if (!me?.is_active || !["owner", "manager", "cashier"].includes(me.role)) throw new Fail(403, "Only the owner, a manager or a cashier can take orders.");
    return data.user;
  }
  // every Supabase login, by id (a café has a handful, so one page of 1000 is plenty)
  async function allLogins() {
    const { data, error } = await db().auth.admin.listUsers({ page: 1, perPage: 1000 });
    if (error) { console.error("[kaapi] Supabase (list logins):", error.message); throw new Fail(503, "We can't reach the café's system right now. Please try again in a minute."); }
    return new Map(data.users.map((u) => [u.id, u]));
  }
  // where the invite and password emails send people: the admin page of the site the owner is using
  function adminAddress(req) {
    const origin = String(req.headers.origin || "");
    const base = /^https?:\/\/[\w.-]+(:\d+)?$/.test(origin) ? origin : env.SITE_URL || "https://efac-pohs.vercel.app";
    return `${base.replace(/\/$/, "")}/admin.html`;
  }

  /* The kitchen PIN: the one the owner saved in Settings (kitchen_pin, 024_staff-settings-refunds.sql, a salted hash
     only this server can read), or until then KITCHEN_PIN from the server settings. Read again every 30 seconds. */
  let savedPin = { at: 0, row: null };
  async function readSavedPin() {
    if (Date.now() - savedPin.at < 30_000) return savedPin.row;
    const { data, error } = await db().from("kitchen_pin").select("salt, pin_hash").maybeSingle();
    if (error && !/kitchen_pin/.test(error.message)) console.error("[kaapi] Supabase (read kitchen PIN):", error.message);
    savedPin = { at: Date.now(), row: error ? null : data };
    return savedPin.row;
  }
  async function needPin(req) {
    const saved = hasSupabase() ? await readSavedPin() : null;
    if (!saved && !pin) throw new Fail(503, "Set KITCHEN_PIN on the server first.");
    const key = "pin" + clientIp(req);
    if ((hits.get(key) || []).filter((t) => Date.now() - t < 10 * MIN).length >= 10) throw new Fail(429, "Too many wrong PINs. Wait 10 minutes.");
    const typed = String(req.headers["x-kitchen-pin"] || "");
    const right = saved ? same(sha(saved.salt + typed), saved.pin_hash) : same(typed, pin);
    if (!right) {
      limit(key, 10, 10 * MIN, "Too many wrong PINs. Wait 10 minutes.");
      throw new Fail(401, "Wrong PIN.");
    }
  }

  const routes = {
    // demo: only with no Supabase do the pages run everything as the in-browser demo (demo-api.js), where orders stay in that browser.
    // demoOtp: until WhatsApp is set up, the login code shows on screen, but orders still go to Supabase, the admin and the KOT printer
    "GET /api/config": () => ({ demo: !hasSupabase(), demoOtp: demoLogin, pushKey: vapid ? publicKeyOf(vapid) : null }),

    /* this browser wants to hear about the customer's orders: up to 5 browsers each */
    "POST /api/push": async (req, body) => {
      const u = await needUser(req), endpoint = String(body.endpoint || ""), p256dh = String(body.keys?.p256dh || ""), auth = String(body.keys?.auth || "");
      if (!pushHostOk(endpoint, dev) || endpoint.length > 1000 || !/^[\w-]{80,100}$/.test(p256dh) || !/^[\w-]{16,30}$/.test(auth)) throw new Fail(400, "That browser can't take notifications.");
      must(await db().from("customer_push").upsert({ endpoint, customer_id: u.id, p256dh, auth, created_at: new Date().toISOString() }, { onConflict: "endpoint" }), "save alerts");
      const mine = must(await db().from("customer_push").select("endpoint").eq("customer_id", u.id).order("created_at", { ascending: false }), "read alerts");
      if (mine.length > 5) must(await db().from("customer_push").delete().in("endpoint", mine.slice(5).map((x) => x.endpoint)), "trim alerts");
      return { ok: true };
    },

    /* the admin panel calls this straight after staff move an order on, so the customer's notification goes out at once.
       It only sends news for steps already saved in the database, so calling it more often does no harm. */
    "POST /api/order-news": async (req) => {
      limit("news" + clientIp(req), 60, MIN, "Too many updates. Please wait a moment.");
      await advanceOrders(true);
      return { ok: true };
    },

    /* removes the account and its logins; past orders stay for the café's records under the same name, with no customer attached.
       Only once every order is paid (or cancelled by the café). Orders have no served step any more, so that isn't asked for. */
    "POST /api/account-delete": async (req, body, res) => {
      const u = await needUser(req);
      const mine = must(await db().from("orders").select("*")
        .eq("customer_id", u.id).not("placed_at", "is", null).neq("status", "cancelled")
        .order("placed_at", { ascending: false }), "read orders");
      const unpaid = mine.find((o) => !o.paid_at);
      if (unpaid) throw new Fail(409, `Your order #${unpaid.running_bill_number ?? unpaid.bill_number ?? unpaid.order_number} hasn't been paid yet. Please pay at the counter, then you can delete your account.`);
      // the orders keep the name they were placed under; with no customer attached the admin shows it as "Inactive"
      must(await db().from("orders").update({ customer_id: null }).eq("customer_id", u.id), "unlink orders");
      must(await db().from("customers").delete().eq("id", u.id), "delete customer"); // logins and alerts go with it (on delete cascade)
      must(await db().from("login_codes").delete().eq("phone", u.phone), "delete login code"); // their name and phone from the last login code
      res.setHeader("Set-Cookie", "kaapi=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0");
      return { ok: true };
    },

    /* ---------- Staff (admin > Staff): the owner only. Logins are made and removed here because that needs the
       secret key; the admin sends its own Supabase login so the server can check that it really is the owner. ---------- */
    "GET /api/staff": async (req) => {
      await needOwner(req);
      const people = must(await db().from("staff_members").select("*").order("created_at"), "read staff");
      const logins = await allLogins();
      return {
        staff: people.map((p) => {
          const login = logins.get(p.user_id);
          return {
            userId: p.user_id, fullName: p.full_name, role: p.role, isActive: p.is_active, phone: p.phone ?? "",
            email: login?.email ?? "", lastLogin: login?.last_sign_in_at ?? null,
            invitePending: Boolean(login && !login.last_sign_in_at && !login.email_confirmed_at),
          };
        }),
      };
    },
    "POST /api/staff-invite": async (req, body) => {
      await needOwner(req);
      const fullName = String(body.fullName || "").trim().slice(0, 80), email = String(body.email || "").trim().toLowerCase();
      const role = String(body.role || ""), phone = String(body.phone || "").replace(/\D/g, "");
      if (!fullName) throw new Fail(400, "Enter their name.");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Fail(400, "That email doesn't look right. Please check it.");
      if (!["owner", "manager", "cashier", "kitchen"].includes(role)) throw new Fail(400, "Pick a role.");
      if (phone && !/^[6-9]\d{9}$/.test(phone)) throw new Fail(400, "Enter a 10-digit mobile number, or leave it empty.");
      limit("invite" + clientIp(req), 20, 60 * MIN, "Too many invites. Please wait a while.");
      const invited = await db().auth.admin.inviteUserByEmail(email, { redirectTo: adminAddress(req), data: { full_name: fullName } });
      let userId = invited.data?.user?.id;
      if (invited.error) {
        // a login with this email exists already (e.g. someone removed from the staff list before): add it back
        if (!/already been registered|already exists/i.test(invited.error.message)) {
          console.error("[kaapi] Supabase (invite staff):", invited.error.message);
          throw new Fail(502, /rate limit/i.test(invited.error.message)
            ? "Supabase has sent too many emails for now. Please try again in an hour, or set up your own email sender in Supabase."
            : "We couldn't send the invite email. Check that email is set up in Supabase, then try again.");
        }
        userId = [...(await allLogins()).values()].find((login) => login.email?.toLowerCase() === email)?.id;
        if (!userId) throw new Fail(409, "Someone already uses this email.");
        const onStaff = must(await db().from("staff_members").select("user_id").eq("user_id", userId).maybeSingle(), "read staff");
        if (onStaff) throw new Fail(409, "This person is already on the staff list.");
      }
      must(await db().from("staff_members").insert({ user_id: userId, full_name: fullName, role, phone: phone || null }), "add staff");
      return { ok: true, invited: !invited.error };
    },
    // sends them an email to set a new password (also how an invite that ran out is sent again)
    "POST /api/staff-password-email": async (req, body) => {
      await needOwner(req);
      const login = (await allLogins()).get(String(body.userId || ""));
      if (!login?.email) throw new Fail(404, "That person isn't there any more.");
      limit("invite" + clientIp(req), 20, 60 * MIN, "Too many emails. Please wait a while.");
      const { error } = await db().auth.resetPasswordForEmail(login.email, { redirectTo: adminAddress(req) });
      if (error) {
        console.error("[kaapi] Supabase (password email):", error.message);
        throw new Fail(502, "We couldn't send the email. Check that email is set up in Supabase, then try again.");
      }
      return { ok: true };
    },
    "POST /api/staff-remove": async (req, body) => {
      const owner = await needOwner(req);
      const userId = String(body.userId || "");
      if (!UUID.test(userId)) throw new Fail(400, "That person isn't there any more.");
      if (userId === owner.id) throw new Fail(400, "You can't remove yourself.");
      const { error } = await db().auth.admin.deleteUser(userId); // their staff row and alerts go with it
      if (error) {
        if (/last_owner/.test(error.message)) throw new Fail(400, "The café needs at least one owner who can log in.");
        console.error("[kaapi] Supabase (remove staff):", error.message);
        throw new Fail(502, "We couldn't remove them. Please try again.");
      }
      return { ok: true };
    },

    "GET /api/menu": async () => ({ menu: await freshMenu() }),

    /* A walk-in order, placed by staff in the admin (Tables > New order, 046_walk-in-orders.sql) for guests who don't scan
       the QR. Priced from the menu like a QR order, with money off only if staff give it (discountPercent). No customer
       account, so no stars or rewards. table: a free table, or 0 for takeaway; addToTable: more items for a table in use. */
    "POST /api/staff-order": async (req, body) => {
      const staff = await needOrderTaker(req);
      limit("staff-order" + staff.id, 120, 60 * MIN, "Too many orders. Please wait a while.");
      await freshMenu();
      const isTakeaway = body.takeaway === true, table = isTakeaway ? 0 : Number(body.table), addToTable = !isTakeaway && body.addToTable === true;
      if (!isTakeaway && !isTable(table)) throw new Fail(400, "Pick a table, or choose Takeaway.");
      const name = String(body.name || "").trim().slice(0, 40);
      if (name.length < 2) throw new Fail(400, "Enter the guest's name.");
      const phone = String(body.phone || "").replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, "");
      if (phone && !/^[6-9]\d{9}$/.test(phone)) throw new Fail(400, "Enter a 10-digit mobile number, or leave it empty.");
      const people = body.people == null || body.people === "" ? null : Number(body.people);
      if (people !== null && !(Number.isInteger(people) && people >= 1 && people <= MOST_PEOPLE)) throw new Fail(400, `People: 1 to ${MOST_PEOPLE}.`);
      if (!isTakeaway && people === null) throw new Fail(400, "Enter how many people are at the table.");
      const percent = Number(body.discountPercent || 0);
      if (!(Number.isInteger(percent) && percent >= 0 && percent <= 100)) throw new Fail(400, "Discount: a whole number from 0 to 100.");
      const items = readItems(body);
      const subtotal = items.reduce((sum, i) => sum + i.price * i.qty, 0), discount = Math.round(subtotal * percent / 100);
      const charges = CHARGES_ON ? chargesOn(subtotal - discount) : { serviceCharge: 0, cgst: 0, sgst: 0 };
      const answer = await db().rpc("place_staff_order", {
        p_staff_id: staff.id, p_table_number: table, p_add_to_table: addToTable, p_customer_name: name, p_phone: phone || null,
        p_people_count: people, p_items: items, p_request_key: String(body.key || "").slice(0, 60) || null,
        p_subtotal: subtotal, p_discount: discount, p_discount_percent: percent,
        p_service_charge: charges.serviceCharge, p_cgst: charges.cgst, p_sgst: charges.sgst,
      });
      if (answer.error?.code === "PGRST202") throw new Fail(503, "Walk-in orders need supabase/migrations/046_walk-in-orders.sql. Run it in the Supabase SQL Editor, then try again.");
      if (answer.error?.message === "table_in_use") throw new Fail(409, `Table ${table} has guests now. Pick another table.`, "table_in_use");
      if (answer.error?.message === "not_allowed") throw new Fail(403, "Only the owner, a manager or a cashier can take orders.");
      if (answer.error?.message === "bad_order") throw new Fail(400, "Something in this order isn't right. Please check it and try again.");
      stockFail(answer);
      const orderId = must(answer, "place walk-in order");
      if (items.some((i) => findItem(i.id.split("~").pop())?.stockLeft !== undefined)) menuReadAt = 0; // stock went down
      kot.nudge(); // the KOT and BOT print straight away
      const order = await findOrder((q) => q.eq("id", orderId), "read order");
      return { order: { id: order.id, number: order.running_bill_number ?? order.bill_number ?? order.order_number, kotNumber: order.bill_number ?? order.order_number, table: order.table_number, total: order.total } };
    },

    /* the tables other customers are sitting at: the menu page warns before this customer tries to order at one */
    "GET /api/tables-in-use": async (req) => {
      const u = await needUser(req);
      limit("in-use" + u.phone, 60, MIN, "Too many tries. Please wait a minute.");
      return { inUse: await tablesInUseByOthers(u) };
    },

    /* a table's QR was just scanned: is its code right? (the menu page asks before showing the order buttons) */
    "POST /api/table-pass": async (req, body) => {
      limit("pass" + clientIp(req), 30, MIN, "Too many tries. Please wait a minute.");
      await freshMenu();
      const table = Number(body.table);
      if (!isTable(table)) throw new Fail(400, "This table isn't in use. Please ask our staff.");
      await checkTablePass(table, body.tableKey);
      return { ok: true };
    },

    // areaLeft: how long this customer can still order before their location is checked again (milliseconds)
    "GET /api/me": async (req) => {
      const u = await currentUser(req);
      return { user: u ? await userOut(u) : null, areaLeft: u && areaCookie(req) ? areaPassLeft(req, (await readArea()) || {}) : 0 };
    },

    /* is this customer at the café? If so they can order for the next hour */
    "POST /api/ordering-area": async (req, body, res) => {
      const u = await needUser(req);
      limit("area" + u.phone, 40, 10 * MIN, "Too many tries. Please wait a few minutes.");
      const area = await readArea();
      if (!area?.ordering_area_on) return { left: AREA_PASS_LIFE }; // switched off a moment ago
      needInside(area, body.location);
      const until = Date.now() + AREA_PASS_LIFE, secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
      res.setHeader("Set-Cookie", `kaapi_area=${until}.${areaSeal(until, req, area)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${AREA_PASS_LIFE / 1000}${secure}`);
      return { left: AREA_PASS_LIFE };
    },

    "POST /api/otp": async (req, body) => {
      const name = String(body.name || "").trim().slice(0, 40), phone = readPhone(body.phone);
      if (name.length < 2) throw new Fail(400, "Please enter your name.");
      const old = await readCode(phone), now = Date.now();
      if (old && now - Date.parse(old.sent_at) < RESEND_WAIT) throw new Fail(429, "Please wait a few seconds before asking for another code.");
      const sameHour = old && now - Date.parse(old.sends_since) < 60 * MIN;
      if (sameHour && old.sends >= 5) throw new Fail(429, "Too many codes requested. Please try again in an hour.");
      limit("otpip" + clientIp(req), 60, 60 * MIN, "Too many codes requested. Please try again later.");
      const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      must(await db().from("login_codes").upsert({
        phone, name, code_hash: sha(phone + code), tries: 0, sent_at: new Date(now).toISOString(),
        sends: sameHour ? old.sends + 1 : 1, sends_since: sameHour ? old.sends_since : new Date(now).toISOString(),
      }, { onConflict: "phone" }), "save login code");
      if (!whatsapp) return { sent: true, demoCode: code };
      try { await sendWhatsApp(phone, code); } catch (e) {
        must(await db().from("login_codes").update({ code_hash: null, sent_at: new Date(0).toISOString() }).eq("phone", phone), "clear login code");
        throw e;
      }
      return { sent: true };
    },

    "POST /api/verify": async (req, body, res) => {
      const phone = readPhone(body.phone), o = await readCode(phone);
      if (!o?.code_hash || Date.now() - Date.parse(o.sent_at) > OTP_LIFE) throw new Fail(400, "That code has expired. Please ask for a new one.");
      if (o.tries >= 5) throw new Fail(429, "Too many wrong tries. Please ask for a new code.");
      // count this try first; two tries sent at once can't both count as the same one
      const counted = must(await db().from("login_codes").update({ tries: o.tries + 1 }).eq("phone", phone).eq("tries", o.tries).select("phone"), "count try");
      if (!counted.length) throw new Fail(429, "Please wait a moment and try again.");
      if (!same(o.code_hash, sha(phone + String(body.code || "")))) throw new Fail(400, "That code isn't right. Please check and try again.");
      // a code works once
      const used = must(await db().from("login_codes").update({ code_hash: null }).eq("phone", phone).eq("code_hash", o.code_hash).select("phone"), "use login code");
      if (!used.length) throw new Fail(400, "That code has already been used. Please ask for a new one.");
      // new customers are added; returning ones keep their stars and get their name updated
      const u = must(await db().from("customers").upsert({ phone, name: o.name }, { onConflict: "phone" }).select(CUSTOMER_COLUMNS).single(), "save customer");
      const token = randomBytes(32).toString("hex"), now = new Date();
      must(await db().from("customer_sessions").delete().lt("expires_at", now.toISOString()), "clear old logins");
      must(await db().from("customer_sessions").insert({ token_hash: sha(token), customer_id: u.id, expires_at: new Date(now.getTime() + SESSION_LIFE).toISOString() }), "save login");
      const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
      res.setHeader("Set-Cookie", `kaapi=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_LIFE / 1000}${secure}`);
      return { user: await userOut(u) };
    },

    "POST /api/logout": async (req, body, res) => {
      const t = cookieToken(req);
      if (t) must(await db().from("customer_sessions").delete().eq("token_hash", sha(t)), "log out");
      if (t && body?.endpoint) must(await db().from("customer_push").delete().eq("endpoint", String(body.endpoint)), "stop alerts"); // this browser stops hearing about the orders
      res.setHeader("Set-Cookie", "kaapi=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0");
      return { ok: true };
    },

    "GET /api/orders": async (req) => {
      const u = await needUser(req);
      await advanceOrders();
      const orders = must(await db().from("orders").select(ORDER_COLUMNS)
        .eq("customer_id", u.id).not("placed_at", "is", null)
        .order("created_at", { ascending: false }).limit(10), "read orders");
      // the orders that counted for a reward in the last 13 months, for the profile (none before 040_rewards.sql)
      const counted = await db().from("orders").select("running_bill_number, bill_number, order_number, placed_at, subtotal, star_rule, star_window_start, reward_rule, reward_prize, reward_started_at")
        .eq("customer_id", u.id).not("placed_at", "is", null).neq("status", "cancelled").gte("placed_at", new Date(Date.now() - 400 * DAY).toISOString())
        .or("star_rule.not.is.null,reward_rule.not.is.null").order("placed_at", { ascending: false }).limit(300);
      return { user: await userOut(u), orders: orders.map(publicOrder), history: counted.error ? [] : counted.data.map(historyLine) };
    },

    "POST /api/orders": async (req, body) => {
      await freshMenu(); // prices, tables and rules as they are in Supabase right now
      const u = await needUser(req), table = Number(body.table);
      if (!isTable(table)) throw new Fail(400, "Please choose your table first."); // a table the café has (removed ones are refused)
      if (!WEB_ORDERING) await checkTablePass(table, body.tableKey); // website ordering off: only from the table's QR
      const people = body.people == null ? null : Number(body.people); // none: a page opened before this was asked
      if (people !== null && !(Number.isInteger(people) && people >= 1 && people <= MOST_PEOPLE)) throw new Fail(400, "Please tell us how many people are at your table.");
      const key = String(body.key || "").slice(0, 60) || null;
      if (key) { // the same tap sent twice
        const sent = await findOrder((q) => q.eq("customer_id", u.id).eq("request_key", key), "read order");
        if (sent) return { order: publicOrder(sent), user: await userOut(u) };
      }
      if ((await tablesInUseByOthers(u)).includes(table)) throw new Fail(409, tableInUseText(table), "table_in_use"); // someone else is sitting there
      const items = readItems(body);
      const area = await readArea();
      if (area?.ordering_area_on && !areaPassLeft(req, area)) needInside(area, body.location); // no pass, or it has run out
      limit("order" + u.phone, 20, 60 * MIN, "Too many orders. Please wait a while.");
      const orderId = await placeOrder(u, table, items, key, people, readChoice(body));
      if (items.some((i) => findItem(i.id.split("~").pop())?.stockLeft !== undefined)) menuReadAt = 0; // stock went down: the next menu read shows it
      kot.nudge(); // the kitchen ticket prints straight away
      const order = await findOrder((q) => q.eq("id", orderId), "read order");
      await pushStaff(order).catch((e) => console.error("[kaapi] staff alert:", e.message)); // the order is placed whatever happens here
      return { order: publicOrder(order), user: await userOut(await reloadUser(u.id)) };
    },

    /* The toss or spin for a reward, in the cart before ordering (040_rewards.sql). rule: the reward; items: the cart now,
       which must be in that reward's range with the reward ready (or, for "first", the customer's first order, big enough).
       One spin per reward: the result is kept on the customer's card, and asking again gives the same one, until the reward
       is used or its month ends. If what was won has run out since, they spin again. */
    "POST /api/reward-spin": async (req, body) => {
      const u = await needUser(req);
      limit("spin" + u.phone, 30, 60 * MIN, "Too many tries. Please wait a while.");
      menuReadAt = 0; await freshMenu(); // the stock as it is right now, so nobody wins an item that has run out
      const items = readItems(body), user = await userOut(u), ruleId = String(body.rule || ""), rule = rewardRule(ruleId);
      if (!user.loyalty || !rule) throw new Fail(400, "That reward isn't on right now.");
      const bill = priceOrder(items, user, Date.now(), { first: "spin", big: "spin" }), card = rewardCard(user, ruleId);
      if (bill.needs !== "spin" || bill.needsRule !== ruleId) {
        if (card.prize) return { prize: card.prize, user }; // spun already: the same result
        throw new Fail(409, `Your order isn't in the range for ${rule.name} right now. Please check your order.`);
      }
      const slots = prizeSlots(rule);
      if (!slots.length) throw new Fail(503, `${rule.name} has nothing in stock to win right now. Please ask our staff.`);
      const won = landOn(rule, slots, randomInt(slots.length)); // "Always win" in the admin, or random
      const prize = { id: won.id, kind: won.kind, label: won.label, itemIds: won.itemIds, categoryId: won.categoryId ?? null, ...(won.kind === "percent" ? { percent: won.percent } : {}) };
      if (isChoiceOffer(ruleId)) must(await db().from("customer_rewards").upsert({ customer_id: u.id, rule_id: ruleId }, { onConflict: "customer_id,rule_id", ignoreDuplicates: true }), "save spin");
      let save = db().from("customer_rewards").update({ prize, updated_at: new Date().toISOString() }).eq("customer_id", u.id).eq("rule_id", ruleId);
      const runOut = card.prize && card.prize.kind !== "percent" && !prizeChoices(card.prize).length; // what was won has run out since
      save = runOut ? save.eq("prize->>id", String(card.prize.id)) : save.is("prize", null);
      must(await save.select("rule_id"), "save spin");
      const after = await userOut(u); // two taps at once: the first one's result counts
      return { prize: rewardCard(after, ruleId).prize || prize, user: after };
    },

    /* the print helper in the café (kaapi-kot.exe, with a print key: 048_print-helper-key.sql) asks every 30 seconds:
       customers get the news of their orders (cancelled, …) even when nobody has the site open. The alert keys stay here. */
    "POST /api/print-clock": async (req) => {
      const key = String(req.headers["x-print-key"] || "");
      if (!/^kpk_[0-9a-f]{64}$/.test(key)) throw new Fail(401, "This print key is wrong.");
      limit("clock" + sha(key).slice(0, 16), 20, MIN, "Too many tries. Please wait a minute.");
      const found = must(await db().from("print_helper_keys").select("id").eq("key_hash", sha(key)).is("turned_off_at", null), "check print key");
      if (!found.length) throw new Fail(401, "This print key is wrong or has been turned off.");
      await advanceOrders(true);
      return { ok: true };
    },

    /* the kitchen screen: today's orders (café time, India), newest first. Orders aren't moved through steps any more:
       once placed, the kitchen makes it and staff bring it over; the screen only lists them and reprints KOTs. */
    "GET /api/kitchen": async (req) => {
      await needPin(req);
      await advanceOrders();
      const kotOn = await isKotOn();
      // with KOT printing, each order also says whether its ticket has printed (007_kot-printing.sql, 008_live-server.sql)
      const orders = must(await db().from("orders").select(ORDER_COLUMNS + (kotOn ? ", kot_printed_at, kot_requested_at" : ""))
        .not("placed_at", "is", null).neq("status", "cancelled") // a cancelled order leaves the kitchen (014_order-cancel.sql)
        .gte("placed_at", cafeDayStart().toISOString())
        .order("placed_at", { ascending: false }), "read kitchen orders");
      // a ticket asked for over a minute ago and still not printed: the printer (or the print helper) isn't working
      const stuck = orders.some((o) => !o.kot_printed_at && Date.now() - Date.parse(o.kot_requested_at) > MIN);
      return {
        orders: orders.map((o) => ({ ...publicOrder(o), name: o.customer_name, ...(kotOn && { kotPrinted: Boolean(o.kot_printed_at) }) })),
        printer: kotOn ? { on: true, ok: kot.health().ok && !stuck } : { on: false },
      };
    },
    "POST /api/kitchen-kot": async (req, body) => { // "Reprint KOT" on the kitchen screen: back in the print queue
      await needPin(req);
      const id = String(body.id || "");
      if (!(await isKotOn())) throw new Fail(400, "KOT printing is off, or no printer is switched on (admin, Settings).");
      const again = UUID.test(id) ? must(await db().from("orders")
        .update({ kot_printed_at: null, kot_reprint: true, kot_requested_at: new Date().toISOString() })
        .eq("id", id).not("placed_at", "is", null).neq("status", "cancelled").select("id"), "reprint KOT") : [];
      if (!again.length) throw new Fail(400, "That order isn't there any more.");
      kot.nudge();
      return { ok: true };
    },
  };

  async function readBody(req) {
    if (!/^application\/json/.test(req.headers["content-type"] || "")) throw new Fail(415, "Send JSON.");
    let text = "";
    for await (const chunk of req) { text += chunk; if (text.length > 20_000) throw new Fail(413, "Too large."); }
    if (!text && req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) return req.body; // Vercel may have read it already
    try { const v = JSON.parse(text || "{}"); return v && typeof v === "object" ? v : {}; } catch { throw new Fail(400, "Bad JSON."); }
  }

  return Object.assign(async function api(req, res, next) {
    const path = (req.url || "").split("?")[0];
    if (!path.startsWith("/api/")) return next();
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-store");
    try {
      const route = Object.hasOwn(routes, `${req.method} ${path}`) && routes[`${req.method} ${path}`];
      if (!route) throw new Fail(404, "Not found.");
      const body = req.method === "POST" ? await readBody(req) : null;
      res.end(JSON.stringify(await route(req, body, res)));
    } catch (e) {
      if (!(e instanceof Fail)) console.error("[kaapi]", e);
      res.statusCode = e.status || 500;
      res.end(JSON.stringify({ error: e instanceof Fail ? e.message : "Something went wrong. Please try again.", ...(e instanceof Fail && e.code && { code: e.code }) }));
    }
  }, { advanceOrders });
}
