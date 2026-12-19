/* npm run supabase:seed-menu: copies the starting menu and rules from menu-data.js into Supabase, once.
   If Supabase already has a menu it stops, so changes made in the admin are never overwritten.
   npm run supabase:seed-menu -- --replace   writes the starting menu over what is there (items added in Supabase stay). */
import { existsSync } from "node:fs";
import { getSupabase, hasSupabase } from "./supabase-client.js";
import {
  ADD_ONS, CATEGORIES, MENU, OFFERS, POPULAR, PRIZES, PRIZE_PHOTOS,
  DRINK_MIN_ORDER, REWARD_TIERS, SPIN_MIN_ORDER, STARS_NEEDED, STAR_MIN_ORDER, TABLES,
} from "../menu-data.js";

// Stopping with a message. (Not process.exit(): on Windows that can crash while a network connection is still closing.)
class Stop extends Error {}
const fail = (msg) => { throw new Stop(msg); };

async function seedMenu() {
  if (existsSync(".env")) process.loadEnvFile(".env");
  if (!hasSupabase()) fail("SUPABASE_URL and SUPABASE_SECRET_KEY are missing from .env.");

  const supabase = getSupabase();
  const write = async (label, request) => {
    const { error } = await request;
    if (error) fail(`${label}: ${error.message}`);
    console.log(`  ✓ ${label}`);
  };

  const { count, error } = await supabase.from("menu_items").select("*", { count: "exact", head: true });
  if (error) fail(`menu_items: ${error.message}. Run supabase/migrations/003_menu-and-rules.sql in the Supabase SQL Editor first.`);
  if (count && !process.argv.includes("--replace")) fail(`Supabase already has ${count} menu items, so nothing was changed. Add --replace to write the starting menu over them.`);

  console.log("\n  Copying the starting menu from menu-data.js into Supabase");

  // categories first without their cover picture (the items don't exist yet), then the items, then the covers
  await write(`${CATEGORIES.length} categories`, supabase.from("menu_categories").upsert(
    CATEGORIES.map(([id, name], i) => ({ id, name, sort_order: (i + 1) * 10 })), { onConflict: "id" }));

  await write(`${MENU.length} items`, supabase.from("menu_items").upsert(
    MENU.map((item, i) => {
      const rank = POPULAR.indexOf(item.id);
      return {
        id: item.id, category_id: item.cat, name: item.name, note: item.desc || "", price: item.price,
        photo_path: item.img, is_available: true, popular_rank: rank < 0 ? null : rank + 1, sort_order: (i + 1) * 10,
      };
    }), { onConflict: "id" }));

  for (const [id, , coverItemId] of CATEGORIES) {
    const { error: coverError } = await supabase.from("menu_categories").update({ cover_item_id: coverItemId }).eq("id", id);
    if (coverError) fail(`cover picture for ${id}: ${coverError.message}`);
  }
  console.log("  ✓ category pictures");

  await write("add-on rules", supabase.from("menu_add_on_rules").upsert(
    Object.entries(ADD_ONS).flatMap(([categoryId, ids]) => ids.map((addOnId, i) => ({ category_id: categoryId, add_on_item_id: addOnId, sort_order: (i + 1) * 10 }))),
    { onConflict: "category_id,add_on_item_id" }));

  await write("cafe rules", supabase.from("cafe_settings").upsert({
    id: true, table_count: TABLES, stars_needed: STARS_NEEDED, drink_min_order: DRINK_MIN_ORDER, star_min_order: STAR_MIN_ORDER,
    reward_low_min: REWARD_TIERS[0][0], reward_low_percent: REWARD_TIERS[0][1],
    reward_high_min: REWARD_TIERS.at(-1)[0], reward_high_percent: REWARD_TIERS.at(-1)[1],
    spin_min_order: SPIN_MIN_ORDER,
  }, { onConflict: "id" }));

  await write(`${OFFERS.length} order offers`, supabase.from("order_offers").upsert(
    OFFERS.map(([minSubtotal, percentOff]) => ({ min_subtotal: minSubtotal, percent_off: percentOff, is_active: true })), { onConflict: "min_subtotal" }));

  const prizeNames = [...new Set([...PRIZES, ...Object.keys(PRIZE_PHOTOS)])];
  await write(`${prizeNames.length} wheel prizes`, supabase.from("wheel_prizes").upsert(
    prizeNames.map((name, i) => ({ name, photo_item_id: PRIZE_PHOTOS[name] || null, is_active: PRIZES.includes(name), sort_order: (i + 1) * 10 })),
    { onConflict: "name" }));

  console.log("\n  Done. The site now reads its menu from Supabase.\n");
}

seedMenu().catch((e) => {
  if (!(e instanceof Stop)) throw e;
  console.error(`\n  ✗ ${e.message}\n`);
  process.exitCode = 1;
});
