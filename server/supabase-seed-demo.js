/* npm run supabase:seed-demo: makes the DEMO admin login and fills a demo database with made-up sample data, so client
   demos show a working café: customers, about three weeks of orders and payments, a few open tables, complaints and
   loyalty stars. Every name and phone number is invented (phones 90000001xx). Run it once, after the menu is loaded.

   The demo login: DEMO_ADMIN_EMAIL / DEMO_ADMIN_PASSWORD from .env, or demo@cafeadmin.in / demo@19. It is made an owner.
   If the database already has customers or orders it stops, so real data is never touched.
   npm run supabase:seed-demo -- --replace   deletes ALL customers, orders, complaints and stars first (demo databases only).
   npm run supabase:seed-demo -- --login-only   only makes (or resets) the demo login. */
import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { getSupabase, hasSupabase } from "./supabase-client.js";

class Stop extends Error {}
const fail = (msg) => { throw new Stop(msg); };

const MINUTE = 60_000, DAY = 24 * 60 * MINUTE, IST = 330 * MINUTE; // India is UTC+5:30
const DAYS = 21;                       // days of history, today included
const OPEN_TABLES = [3, 7, 9];         // tables with guests right now (unpaid orders)
const OWNER_NAME = "Demo Owner";

const CUSTOMER_NAMES = [
  "Vikram", "Meera", "Rohan", "Arjun", "Sneha", "Ananya", "Priya", "Karan",
  "Divya", "Aditya", "Kavya", "Rahul", "Nikhil", "Pooja", "Siddharth", "Lakshmi",
];
// coffee sells most
const CATEGORY_WEIGHTS = {
  "hot-coffee": 10, "iced-coffee": 10, frappes: 4, matcha: 4, shakes: 3, mocktails: 3, tea: 3, breakfast: 4,
  "soups-salads": 2, appetizers: 4, sandwiches: 4, burgers: 3, pide: 3, pasta: 4, mains: 3, desserts: 6, breads: 1,
};
// busier at breakfast, lunch and evening (India time)
const HOUR_WEIGHTS = [[8, 3], [9, 5], [10, 5], [11, 4], [12, 4], [13, 6], [14, 6], [15, 4], [16, 4], [17, 5], [18, 7], [19, 8], [20, 7], [21, 4]];

// fixed-seed random numbers (mulberry32): the same sample every run
function makeRandom(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const random = makeRandom(2026);
const pick = (list) => list[Math.floor(random() * list.length)];
function pickWeighted(entries) {
  let roll = random() * entries.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [item, weight] of entries) { roll -= weight; if (roll <= 0) return item; }
  return entries.at(-1)[0];
}

// India-time helpers
const istDate = (time) => new Date(time + IST).toISOString().slice(0, 10);              // 'YYYY-MM-DD'
const istMidnight = (time) => Date.parse(istDate(time) + "T00:00:00Z") - IST;           // that day's 00:00 in India, as a UTC time

// the bill: offers on the food and drink total, then a 5% service charge and 2.5% + 2.5% GST (as server/api.js and 036)
const OFFERS = [[1999, 10], [999, 5]];
function priceBill(subtotal) {
  const percent = OFFERS.find(([min]) => subtotal >= min)?.[1] ?? 0;
  const discount = Math.round(subtotal * percent / 100);
  const food = subtotal - discount;
  const service = Math.round(food * 5 / 100);
  const gst = Math.round((food + service) * 2.5 / 100);
  return { discount, discount_percent: percent, service_charge: service, cgst: gst, sgst: gst, total: food + service + 2 * gst };
}

async function makeDemoLogin(supabase) {
  const email = (process.env.DEMO_ADMIN_EMAIL || "demo@cafeadmin.in").trim().toLowerCase();
  const password = process.env.DEMO_ADMIN_PASSWORD || "demo@19";
  let user = null;
  for (let page = 1; !user; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
    if (error) fail(`reading the logins: ${error.message}`);
    user = data.users.find((u) => u.email?.toLowerCase() === email) ?? null;
    if (data.users.length < 200) break;
  }
  if (user) {
    const { error } = await supabase.auth.admin.updateUserById(user.id, { password, email_confirm: true });
    if (error) fail(`resetting the demo login's password: ${error.message}`);
    console.log(`  ✓ demo login ${email}: already there, password set again`);
  } else {
    const { data, error } = await supabase.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) fail(`making the demo login: ${error.message}`);
    user = data.user;
    console.log(`  ✓ demo login ${email}: made`);
  }
  const { error } = await supabase.from("staff_members")
    .upsert({ user_id: user.id, full_name: OWNER_NAME, role: "owner", is_active: true }, { onConflict: "user_id" });
  if (error) fail(`making the demo login an owner: ${error.message}`);
  console.log(`  ✓ ${OWNER_NAME} is an owner (every admin page)`);
  return user.id;
}

async function clearSampleData(supabase) {
  const everything = (table, column) => supabase.from(table).delete().not(column, "is", null);
  for (const [table, column] of [["order_complaints", "id"], ["payment_edits", "id"], ["bill_prints", "id"], ["kot_prints", "order_id"],
    ["orders", "id"], ["customer_rewards", "customer_id"], ["customer_sessions", "token_hash"], ["customers", "id"], ["table_clearings", "table_number"]]) {
    const { error } = await everything(table, column);
    if (error) fail(`clearing ${table}: ${error.message}`);
  }
  console.log("  ✓ old customers, orders, complaints and stars removed");
}

async function seedDemo() {
  if (existsSync(".env")) process.loadEnvFile(".env");
  if (!hasSupabase()) fail("SUPABASE_URL and SUPABASE_SECRET_KEY are missing from .env.");
  const supabase = getSupabase();

  console.log("\n  Demo Cafe: demo login and sample data");
  const ownerId = await makeDemoLogin(supabase);
  if (process.argv.includes("--login-only")) return console.log("\n  Done (login only).\n");

  const [{ count: customerCount, error: e1 }, { count: orderCount, error: e2 }] = await Promise.all([
    supabase.from("customers").select("*", { count: "exact", head: true }),
    supabase.from("orders").select("*", { count: "exact", head: true }),
  ]);
  if (e1 || e2) fail(`reading the database: ${(e1 || e2).message}. Run the setup SQL first.`);
  if ((customerCount || orderCount) && !process.argv.includes("--replace")) {
    fail(`The database already has ${customerCount} customers and ${orderCount} orders, so nothing was added. ` +
      "On a DEMO database only, add --replace to delete them and make new sample data.");
  }
  if (customerCount || orderCount) await clearSampleData(supabase);

  // the menu as it is in the database (add-ons and free items left out)
  const { data: menu, error: menuError } = await supabase.from("menu_items").select("id, name, price, category_id").eq("is_available", true).gt("price", 0);
  if (menuError) fail(`reading the menu: ${menuError.message}`);
  const itemsByCategory = new Map();
  for (const item of menu) if (CATEGORY_WEIGHTS[item.category_id]) itemsByCategory.set(item.category_id, [...(itemsByCategory.get(item.category_id) ?? []), item]);
  const categoryEntries = Object.entries(CATEGORY_WEIGHTS).filter(([id]) => itemsByCategory.has(id));
  if (!categoryEntries.length) fail("The menu is empty. Run npm run supabase:seed-menu first.");
  const { data: settings } = await supabase.from("cafe_settings").select("table_count").maybeSingle();
  const tableCount = settings?.table_count || 12;

  const now = Date.now();
  const todayStart = istMidnight(now);

  // customers: the first 6 are regulars and come more often
  const customers = CUSTOMER_NAMES.map((name, index) => ({
    id: randomUUID(), name, phone: `90000001${String(index + 1).padStart(2, "0")}`,
    joined_at: new Date(todayStart - (index < 6 ? 40 + index * 3 : 2 + Math.floor(random() * 25)) * DAY).toISOString(),
  }));
  const customerWeights = customers.map((c, i) => [c, i < 6 ? 5 : 1]);

  const makeItems = () => {
    const lines = random() < .05 ? 7 + Math.floor(random() * 5) : 1 + Math.floor(random() * random() * 5);
    const items = [];
    for (let n = 0; n < lines; n++) {
      const item = pick(itemsByCategory.get(pickWeighted(categoryEntries)));
      const same = items.find((line) => line.menu_item_id === item.id);
      if (same) same.quantity++;
      else items.push({ menu_item_id: item.id, item_name: item.name, unit_price: item.price, quantity: random() < .25 ? 2 : 1 });
    }
    return items;
  };

  // the orders, oldest first
  const orders = [];
  const addOrder = (placedAt, { table, customer, paid = true, seen = true, walkIn = false }) => {
    const items = makeItems();
    const subtotal = items.reduce((sum, line) => sum + line.unit_price * line.quantity, 0);
    const at = new Date(placedAt).toISOString();
    const method = pickWeighted([["UPI", 68], ["Cash", 22], ["Card", 10]]);
    orders.push({
      row: {
        id: randomUUID(), customer_id: walkIn ? null : customer.id, customer_name: walkIn ? pick(["Guest", "Takeaway", "Walk-in guest"]) : customer.name,
        table_number: table, people_count: table === 0 ? null : 1 + Math.floor(random() * 4), subtotal, ...priceBill(subtotal),
        placed_at: at, created_at: at, kot_requested_at: at, kot_printed_at: at,   // printed already: the print helper never prints sample tickets
        seen_at: seen ? new Date(placedAt + MINUTE).toISOString() : null, seen_by_name: seen ? OWNER_NAME : null,
        paid_at: paid ? new Date(placedAt + (25 + Math.floor(random() * 50)) * MINUTE).toISOString() : null, payment_method: paid ? method : null,
        walk_in: walkIn, placed_by: walkIn ? ownerId : null, placed_by_name: walkIn ? OWNER_NAME : null,
        // set below for some orders. Every row needs every key: in a batch, a key missing from one row is saved as null there
        status: "placed", cancelled_at: null, cancelled_by: null, cancelled_by_name: null, cancel_reason: null,
        payment_split: null, star_rule: null, star_window_start: null, reward_ready_earned: false,
      },
      items,
    });
  };

  for (let daysAgo = DAYS - 1; daysAgo >= 0; daysAgo--) {
    const dayStart = todayStart - daysAgo * DAY;
    const weekday = new Date(dayStart + IST).getUTCDay();
    const count = 6 + (weekday === 0 || weekday === 6 ? 4 : 0) + Math.floor(random() * 4);
    const times = Array.from({ length: count }, () => dayStart + pickWeighted(HOUR_WEIGHTS) * 60 * MINUTE + Math.floor(random() * 60) * MINUTE)
      .filter((time) => time < now - 90 * MINUTE)                       // today: only orders already paid and gone
      .sort((a, b) => a - b);
    for (const placedAt of times) {
      const joined = customerWeights.filter(([c]) => Date.parse(c.joined_at) <= placedAt);
      const walkIn = random() < .12 || !joined.length;
      let table = walkIn && random() < .6 ? 0 : 1 + Math.floor(random() * tableCount);
      while (daysAgo === 0 && OPEN_TABLES.includes(table)) table = 1 + (table % tableCount); // the open tables stay free until their guests
      addOrder(placedAt, { table, customer: walkIn ? null : pickWeighted(joined), walkIn });
    }
  }
  // guests at the table right now: not paid yet, two of them not opened by staff yet
  OPEN_TABLES.forEach((table, i) => addOrder(now - [26, 12, 4][i] * MINUTE, { table, customer: customers[i * 2], paid: false, seen: i === 0 }));
  orders.sort((a, b) => Date.parse(a.row.placed_at) - Date.parse(b.row.placed_at));

  // the KOT number of each day (bill_number, 1, 2, 3 …), as place_customer_order gives it
  const perDay = new Map();
  for (const { row } of orders) {
    row.bill_date = istDate(Date.parse(row.placed_at));
    row.bill_number = (perDay.get(row.bill_date) ?? 0) + 1;
    perDay.set(row.bill_date, row.bill_number);
  }

  // two cancelled orders (never paid), and three bills paid by two methods
  const past = orders.filter(({ row }) => row.paid_at && Date.parse(row.placed_at) < todayStart);
  for (const [{ row }, reason] of [[past[Math.floor(past.length * .3)], "Guest had to leave before the food came."], [past[Math.floor(past.length * .7)], "Ordered on the wrong table by mistake."]]) {
    Object.assign(row, { status: "cancelled", paid_at: null, payment_method: null, cancelled_at: new Date(Date.parse(row.placed_at) + 8 * MINUTE).toISOString(), cancelled_by: ownerId, cancelled_by_name: OWNER_NAME, cancel_reason: reason });
  }
  for (const { row } of [past[5], past[Math.floor(past.length / 2)], past.at(-4)]) {
    if (row.status === "cancelled") continue;
    const upi = Math.round(row.total * .6);
    Object.assign(row, { payment_method: "UPI", payment_split: { UPI: upi, Cash: row.total - upi } });
  }

  // loyalty stars (040): each customer's orders in each reward's range, in the last month, up to 5 = reward ready
  const { data: rules } = await supabase.from("reward_rules").select("id, min_subtotal, max_subtotal, stars_needed").not("id", "in", "(first,big)").eq("is_on", true);
  const cards = new Map();
  for (const { row } of orders) {
    if (!row.customer_id || row.status === "cancelled") continue;
    const rule = (rules ?? []).filter((r) => row.subtotal >= r.min_subtotal && (r.max_subtotal == null || row.subtotal <= r.max_subtotal)).sort((a, b) => b.min_subtotal - a.min_subtotal)[0];
    if (!rule) continue;
    const key = `${row.customer_id}|${rule.id}`;
    const card = cards.get(key) ?? { customer_id: row.customer_id, rule_id: rule.id, stars: 0, is_ready: false, started_at: row.placed_at };
    if (card.is_ready) continue;
    card.stars++;
    Object.assign(row, { star_rule: rule.id, star_window_start: card.started_at });
    if (card.stars >= rule.stars_needed) { card.stars = rule.stars_needed; card.is_ready = true; row.reward_ready_earned = true; }
    cards.set(key, card);
  }
  for (const card of cards.values()) {
    // as place_customer_order: midnight (India time) after the same day next month
    const start = new Date(Date.parse(card.started_at) + IST);
    card.ends_at = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, start.getUTCDate() + 1) - IST).toISOString();
  }

  // ---- write it all ----
  const write = async (label, request) => { const { error } = await request; if (error) fail(`${label}: ${error.message}`); };
  await write("customers", supabase.from("customers").insert(customers));
  console.log(`  ✓ ${customers.length} customers (made-up names, phones 9000000101 to 90000001${String(customers.length).padStart(2, "0")})`);
  for (let i = 0; i < orders.length; i += 40) {
    const batch = orders.slice(i, i + 40);
    await write("orders", supabase.from("orders").insert(batch.map((o) => o.row)));
    await write("order items", supabase.from("order_items").insert(batch.flatMap((o) => o.items.map((line) => ({ ...line, order_id: o.row.id })))));
  }
  const paid = orders.filter((o) => o.row.paid_at).length, cancelled = orders.filter((o) => o.row.status === "cancelled").length;
  console.log(`  ✓ ${orders.length} orders over ${DAYS} days (${paid} paid, ${orders.length - paid - cancelled} open now on tables ${OPEN_TABLES.join(", ")}, ${cancelled} cancelled)`);
  await write("loyalty stars", supabase.from("customer_rewards").insert([...cards.values()]));
  console.log(`  ✓ loyalty stars on ${new Set([...cards.values()].map((c) => c.customer_id)).size} customers (${[...cards.values()].filter((c) => c.is_ready).length} rewards ready)`);

  // today's other tables have paid and left: clear them (the open tables stay in use)
  const todayTables = [...new Set(orders.filter(({ row }) => Date.parse(row.placed_at) >= todayStart && !OPEN_TABLES.includes(row.table_number)).map(({ row }) => row.table_number))];
  if (todayTables.length) await write("table clearings", supabase.from("table_clearings").upsert(todayTables.map((table_number) => ({ table_number })), { onConflict: "table_number" }));

  // complaints: one open, two refunded, one closed, on paid orders of the last week
  const recent = orders.filter(({ row }) => row.paid_at && row.status !== "cancelled" && Date.parse(row.placed_at) > now - 7 * DAY && Date.parse(row.placed_at) < todayStart);
  const complaintPlans = [
    [recent.at(-2), "Waited too long", "Food came 40 minutes after ordering.", "open"],
    [recent.at(-6), "Wrong item", "Got an iced latte instead of a hot one.", "refunded"],
    [recent.at(-10), "Food quality", "Pasta was cold.", "refunded"],
    [recent.at(-14), "Other", "Asked for less sugar; happy after we remade it.", "closed"],
  ].filter(([order]) => order);
  const complaints = complaintPlans.map(([{ row, items }, reason, note, status]) => {
    const asked = Math.min(row.total, Math.max(...items.map((line) => line.unit_price)));
    const at = Date.parse(row.paid_at) + 10 * MINUTE;
    return {
      order_id: row.id, reason, note, amount_asked: asked, status, created_by: ownerId, created_by_name: OWNER_NAME, created_at: new Date(at).toISOString(),
      refunded_amount: status === "refunded" ? asked : 0, refund_method: status === "refunded" ? row.payment_method : null,
      close_note: status === "closed" ? "Remade the drink, no refund needed." : null,
      resolved_by: status === "open" ? null : ownerId, resolved_by_name: status === "open" ? null : OWNER_NAME,
      resolved_at: status === "open" ? null : new Date(at + 30 * MINUTE).toISOString(),
    };
  });
  if (complaints.length) await write("complaints", supabase.from("order_complaints").insert(complaints));
  console.log(`  ✓ ${complaints.length} complaints (1 open, 2 refunded, 1 closed)`);

  console.log("\n  Done. Log in to the admin with the demo login to see it.\n");
}

seedDemo().catch((e) => {
  if (!(e instanceof Stop)) throw e;
  console.error(`\n  ✗ ${e.message}\n`);
  process.exitCode = 1;
});
