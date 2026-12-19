/* npm run supabase:check: checks that .env has the Supabase keys and that the tables from
   supabase/migrations/001_initial-schema.sql exist. Reads row counts only; changes nothing. */
import { existsSync } from "node:fs";
import { getSupabase, hasSupabase } from "./supabase-client.js";

if (existsSync(".env")) process.loadEnvFile(".env");

const TABLES = [
  "staff_members", "customers", "customer_sessions", "orders", "order_items",
  "menu_categories", "menu_items", "menu_add_on_rules", "cafe_settings", "order_offers", "wheel_prizes",
  "table_clearings",
];
const fail = (msg) => { console.error(`\n  ✗ ${msg}\n`); process.exit(1); };

if (!hasSupabase()) fail("SUPABASE_URL and SUPABASE_SECRET_KEY are missing from .env.");
if (!process.env.VITE_SUPABASE_URL || !process.env.VITE_SUPABASE_PUBLISHABLE_KEY) {
  console.warn("  ! VITE_SUPABASE_URL or VITE_SUPABASE_PUBLISHABLE_KEY is empty. The admin login (next task) will need them.");
}
if (/^sb_secret_/.test(process.env.VITE_SUPABASE_PUBLISHABLE_KEY || "")) fail("VITE_SUPABASE_PUBLISHABLE_KEY holds the SECRET key. Swap it for the publishable key.");

const supabase = getSupabase();
let missing = 0;
console.log(`\n  Supabase: ${process.env.SUPABASE_URL}`);
for (const table of TABLES) {
  const { count, error } = await supabase.from(table).select("*", { count: "exact", head: true });
  if (error) { missing++; console.log(`  ✗ ${table}: ${error.message}`); }
  else console.log(`  ✓ ${table}: ${count} rows`);
}
if (missing) fail("Some tables are missing. Run the files in supabase/migrations, in number order, in the Supabase SQL Editor.");
// the two kinds of stars (006_drink-stars.sql)
const { error: drinkError } = await supabase.from("customers").select("drink_stars, drinks").limit(1);
if (drinkError) fail(`Drink stars aren't set up yet (${drinkError.message}). Run supabase/migrations/006_drink-stars.sql in the Supabase SQL Editor.`);
console.log("  ✓ drink stars: ready");

// The order function: asked for a customer that doesn't exist, it should answer "customer_not_found" and change nothing
const { error: placeError } = await supabase.rpc("place_customer_order", {
  p_customer_id: "00000000-0000-0000-0000-000000000000", p_table_number: 1, p_items: [], p_request_key: null,
  p_subtotal: 0, p_free_drink: null, p_free_dessert: null, p_discount: 0, p_discount_percent: 0, p_used_reward: false, p_has_spin: false,
  p_drink_min_order: 0, p_star_min_order: 0, p_stars_needed: 1, p_month: "2000-01",
});
if (/customer_not_found/.test(placeError?.message || "")) console.log("  ✓ place_customer_order: ready (with dessert and drink stars)");
else fail(`place_customer_order isn't ready (${placeError?.message || "no answer"}). Run supabase/migrations/020_dessert-stars.sql in the Supabase SQL Editor.`);

// GST, the service charge and daily bill numbers (033_gst-and-daily-bills.sql)
const { error: billError } = await supabase.from("orders").select("service_charge, cgst, sgst, bill_date, bill_number").limit(1);
if (!billError) console.log("  ✓ GST, service charge and daily bill numbers: ready");
else fail(`GST and daily bill numbers aren't set up yet (${billError.message}). Run supabase/migrations/033_gst-and-daily-bills.sql in the Supabase SQL Editor.`);

// Bill numbers that carry on from day to day, beside the KOT number of the day (037_continuous-bill-numbers.sql)
const { error: runningError } = await supabase.from("orders").select("running_bill_number").limit(1);
if (!runningError) console.log("  ✓ Continuous bill numbers: ready");
else fail(`Continuous bill numbers aren't set up yet (${runningError.message}). Run supabase/migrations/037_continuous-bill-numbers.sql in the Supabase SQL Editor.`);

// Beverages and food on their own printers (038_bot-and-kot-printers.sql), and the people at the table (039_people-at-table.sql)
const { data: splitPrinters, error: splitError } = await supabase.from("kot_printers").select("name, prints").eq("is_on", true);
if (!splitError) console.log(`  ✓ BOT and KOT printers: ready (${splitPrinters.map((p) => `${p.name}: ${p.prints}`).join(", ") || "none on"})`);
else fail(`BOT and KOT printers aren't set up yet (${splitError.message}). Run supabase/migrations/038_bot-and-kot-printers.sql in the Supabase SQL Editor.`);
const { error: peopleError } = await supabase.from("orders").select("people_count").limit(1);
if (!peopleError) console.log("  ✓ People at the table: ready");
else fail(`People at the table isn't set up yet (${peopleError.message}). Run supabase/migrations/039_people-at-table.sql in the Supabase SQL Editor.`);

// The table's final bill on the BOT printer (045_bill-prints.sql)
const { error: billPrintsError } = await supabase.from("bill_prints").select("id").limit(1);
if (!billPrintsError) console.log("  ✓ Final bill on the BOT printer: ready");
else fail(`Printing the final bill on the BOT printer isn't set up yet (${billPrintsError.message}). Run supabase/migrations/045_bill-prints.sql in the Supabase SQL Editor.`);

// Walk-in orders placed by staff, dine-in or takeaway (046_walk-in-orders.sql). The function itself only the server can see.
const { error: walkInError } = await supabase.from("orders").select("walk_in, placed_by_name, walk_in_phone").limit(1);
if (!walkInError) console.log("  ✓ Walk-in orders (Tables > New order): ready");
else fail(`Walk-in orders aren't set up yet (${walkInError.message}). Run supabase/migrations/046_walk-in-orders.sql in the Supabase SQL Editor.`);

// The print key for Kaapi KOT on the café computer (048_print-helper-key.sql): read whether one is on; nothing changes
const { data: printKeys, error: printKeyError } = await supabase.from("print_helper_keys").select("made_at, last_seen_at").is("turned_off_at", null);
if (!printKeyError) console.log(`  ✓ Print key for the café computer: ready (${printKeys.length ? `on, last seen ${printKeys[0].last_seen_at || "never"}` : "none made yet: Admin > Settings > Kitchen printers > Print key"})`);
else fail(`The print key isn't set up yet (${printKeyError.message}). Run supabase/migrations/048_print-helper-key.sql in the Supabase SQL Editor.`);
// Printing an older bill again from Payments > Bills with the print key (049_reprint-old-bills.sql): only whether it's there
// (the function answers only the print helper; "not found" means it's missing, anything else means it's there)
const { error: reprintError } = await supabase.rpc("is_bill_to_print", { p_order_id: "00000000-0000-0000-0000-000000000000" });
if (!reprintError || reprintError.code !== "PGRST202") console.log("  ✓ Print older bills again (Payments > Bills > Print): ready");
else fail("Printing bills older than a day from Payments > Bills isn't set up yet. Run supabase/migrations/049_reprint-old-bills.sql in the Supabase SQL Editor.");
// The Water section (050_water-category.sql): only whether it's there
const { data: waterSection, error: waterError } = await supabase.from("menu_categories").select("id").eq("id", "water");
if (!waterError && waterSection.length) console.log("  ✓ Water section (Admin > Menu & pricing > Category): ready");
else fail(`The Water section isn't on the menu yet${waterError ? ` (${waterError.message})` : ""}. Run supabase/migrations/050_water-category.sql in the Supabase SQL Editor.`);

// The rewards (040_rewards.sql): Reward 249, 499, 999, 1999 and the first-order offer, with what they can give
// (prizes read on their own: from 042 the two tables are linked twice, so one can't be read inside the other)
const { data: rewardRules, error: rewardsError } = await supabase.from("reward_rules").select("*").order("sort_order");
const { data: rewardPrizes } = await supabase.from("reward_prizes").select("rule_id").eq("is_on", true);
const prizesOf = (id) => (rewardPrizes || []).filter((p) => p.rule_id === id).length;
const { error: rewardOrdersError } = await supabase.from("orders").select("star_rule, reward_rule, reward_prize").limit(1);
const { error: rewardCardsError } = await supabase.from("customer_rewards").select("customer_id").limit(1);
if (!rewardsError && !rewardOrdersError && !rewardCardsError) console.log(`  ✓ Rewards: ready (${rewardRules.map((r) => `${r.id}${r.is_on ? "" : " off"}: ${prizesOf(r.id)} to win`).join(", ")})`);
else fail(`The rewards aren't set up yet (${(rewardsError || rewardOrdersError || rewardCardsError).message}). Run supabase/migrations/040_rewards.sql in the Supabase SQL Editor.`);
// "Always win" (042) and Reward 1999's 50% off with the spin (043). 041 ("Not now") can't be seen from here: its SQL says ready.
if (!rewardsError && rewardRules.length) {
  const r1999 = rewardRules.find((r) => r.id === "r1999");
  if ("fixed_prize_id" in rewardRules[0]) console.log(`  ✓ Rewards "Always win": ready (${rewardRules.filter((r) => r.fixed_prize_id != null).map((r) => r.id).join(", ") || "all random"})`);
  else fail("Rewards \"Always win\" isn't set up yet. Run supabase/migrations/042_reward-always-win.sql in the Supabase SQL Editor.");
  if ("spin_percent_off" in rewardRules[0]) console.log(`  ✓ Reward 1999 money off with the spin: ready (${r1999?.spin_percent_off ?? 0}%)`);
  else fail("Reward 1999's 50% off with the spin isn't set up yet. Run supabase/migrations/043_reward-1999-bonus.sql in the Supabase SQL Editor.");
}

// Cancelling (014_order-cancel.sql): only staff logins may run it, so the server is refused ("permission denied",
// or "not_allowed" if it gets that far). Either way the function is there and nothing changes.
const { error: cancelError } = await supabase.rpc("cancel_order", { p_order_id: "00000000-0000-0000-0000-000000000000", p_reason: "check only" });
const { error: cancelColumnsError } = await supabase.from("orders").select("cancel_reason, cancelled_by_name").limit(1);
if (/not_allowed|permission denied for function cancel_order/.test(cancelError?.message || "") && !cancelColumnsError) console.log("  ✓ cancel_order: ready (owner and managers only)");
else fail(`Cancelling orders isn't set up yet (${cancelError?.message || cancelColumnsError?.message || "no answer"}). Run supabase/migrations/014_order-cancel.sql in the Supabase SQL Editor.`);
// Staff, roles, settings and refunds (024_staff-settings-refunds.sql): read one row of each; nothing changes
const checks015 = await Promise.all([
  supabase.from("role_page_access").select("role, page, can_see").limit(1),
  supabase.from("order_complaints").select("id, status, refunded_amount").limit(1),
  supabase.from("kitchen_pin").select("id").limit(1),
  supabase.from("cafe_settings").select("cafe_name, cafe_phone, cafe_address, maps_link").limit(1),
  supabase.from("staff_members").select("phone").limit(1),
]);
const error024 = checks015.find((result) => result.error)?.error;
if (!error024) console.log("  ✓ staff, roles, café details, kitchen PIN and refunds: ready");
else fail(`Staff, roles, settings and refunds aren't set up yet (${error024.message}). Run supabase/migrations/024_staff-settings-refunds.sql in the Supabase SQL Editor.`);
// New / seen orders (025_order-seen.sql): the server isn't staff, so mark_order_seen refuses it; nothing changes
const { error: seenError } = await supabase.rpc("mark_order_seen", { p_order_id: "00000000-0000-0000-0000-000000000000" });
const { error: seenColumnsError } = await supabase.from("orders").select("seen_at, seen_by_name").limit(1);
if (/not_allowed|permission denied for function mark_order_seen/.test(seenError?.message || "") && !seenColumnsError) console.log("  ✓ new-order marks (seen): ready");
else fail(`New-order marks aren't set up yet (${seenError?.message || seenColumnsError?.message || "no answer"}). Run supabase/migrations/025_order-seen.sql in the Supabase SQL Editor.`);
// QR sticker text (026_qr-sticker-note.sql): the server isn't the owner, so save_sticker_note refuses it; nothing changes
const { error: noteError } = await supabase.rpc("save_sticker_note", { p_note: "check only" });
const { error: noteColumnError } = await supabase.from("cafe_settings").select("sticker_note").limit(1);
if (/not_allowed|permission denied for function save_sticker_note/.test(noteError?.message || "") && !noteColumnError) console.log("  ✓ QR sticker text: ready");
else fail(`The QR sticker text isn't set up yet (${noteError?.message || noteColumnError?.message || "no answer"}). Run supabase/migrations/026_qr-sticker-note.sql in the Supabase SQL Editor.`);
// Ordering only near the café (034_ordering-area.sql): reads one row; nothing changes
const { error: areaError } = await supabase.from("cafe_settings").select("ordering_area_on, ordering_area_lat, ordering_area_lng, ordering_area_meters").limit(1);
if (!areaError) console.log("  ✓ ordering area: ready");
else fail(`The ordering area isn't set up yet (${areaError.message}). Run supabase/migrations/034_ordering-area.sql in the Supabase SQL Editor.`);
// Kitchen printers set up in the admin (035_kot-printers.sql): reads only
const { data: printers, error: printersError } = await supabase.from("kot_printers").select("name, ip, port, is_on");
if (!printersError) console.log(`  ✓ kitchen printers: ready (${printers.filter((p) => p.is_on).length} on)`);
else fail(`Kitchen printers aren't set up yet (${printersError.message}). Run supabase/migrations/035_kot-printers.sql in the Supabase SQL Editor.`);
// The service charge on a bill (036_bill-service-charge.sql): the server isn't staff, so the function refuses it; nothing changes
const { error: chargeError } = await supabase.rpc("set_bill_service_charge", { p_order_id: "00000000-0000-0000-0000-000000000000", p_is_on: true });
const { error: permissionsError } = await supabase.from("role_permissions").select("role, permission, is_allowed").limit(1);
if (/not_allowed|permission denied for function set_bill_service_charge/.test(chargeError?.message || "") && !permissionsError) console.log("  ✓ service charge on a bill: ready");
else fail(`Changing the service charge on a bill isn't set up yet (${chargeError?.message || permissionsError?.message || "no answer"}). Run supabase/migrations/036_bill-service-charge.sql in the Supabase SQL Editor.`);
// One bill for a table's whole visit (051_one-bill-per-table.sql): the server isn't staff, so the function refuses it; nothing changes
const { error: billEditError } = await supabase.rpc("edit_bill_payment", { p_order_ids: [], p_payments: {}, p_reason: "check" });
if (/not_allowed|permission denied for function edit_bill_payment/.test(billEditError?.message || "")) console.log("  ✓ one bill per table: ready");
else fail(`One bill per table isn't set up yet (${billEditError?.message || "no answer"}). Run supabase/migrations/051_one-bill-per-table.sql in the Supabase SQL Editor.`);
console.log("\n  All good.\n");
