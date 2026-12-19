/* Reads the menu and the cafe's rules from Supabase (supabase/migrations/003_menu-and-rules.sql) and shapes them
   the way menu-data.js has always had them, so applyMenu() can swap them in. Sold-out items are left out. */

/* An item with stock tracked (018_product-stock.sql): stockLeft = how many more can be ordered (0 = out of stock,
   still shown but can't be ordered); lowStock = at or below its low-stock level ("Only 4 left").
   The database has the last word: it refuses an order that needs more than is left. */
const stockOf = (i) => {
  if (!i.track_stock) return {};
  const left = Number(i.stock_left), perOrder = Number(i.stock_per_order);
  return { stockLeft: Math.max(0, Math.floor(left / perOrder + 1e-9)), ...(left <= Number(i.low_stock_at) ? { lowStock: true } : {}) };
};

const answer = ({ data, error }, table) => {
  if (error) throw new Error(`${table}: ${error.message}`);
  return data;
};
/* the rewards (040_rewards.sql), shaped like REWARDS in menu-data.js; null before 040 has been run (no rewards then) */
const isMissing = (error) => /reward_(rules|prizes)|schema cache|does not exist/i.test(error?.message || "");
export function shapeRewards(ruleRows, prizeRows) {
  return ruleRows.map((r) => ({
    id: r.id, name: r.name, min: r.min_subtotal, max: r.max_subtotal, starsNeeded: r.stars_needed, validMonths: r.valid_months,
    play: r.play, spinMin: r.spin_min, percentOff: r.percent_off, spinPercentOff: r.spin_percent_off ?? 0, isOn: r.is_on, // spinPercentOff: 043 fixedPrize: r.fixed_prize_id ?? null, // fixedPrize: "Always win" (042)
    prizes: prizeRows.filter((p) => p.rule_id === r.id && p.is_on)
      .map((p) => ({ id: p.id, kind: p.kind, label: p.label, itemIds: p.item_ids || [], categoryId: p.category_id, ...(p.kind === "percent" ? { percent: p.percent } : {}) })),
  }));
}
async function readRewards(supabase) {
  const [rules, prizes] = await Promise.all([
    supabase.from("reward_rules").select("*").order("sort_order"),
    supabase.from("reward_prizes").select("*").order("sort_order").order("id"),
  ]);
  if (isMissing(rules.error) || isMissing(prizes.error)) return null;
  return shapeRewards(answer(rules, "reward_rules"), answer(prizes, "reward_prizes"));
}

export async function readMenuFromSupabase(supabase) {
  const [categoryRows, itemRows, addOnRows, itemAddOnRows, settings, offerRows, prizeRows, rewards] = await Promise.all([
    supabase.from("menu_categories").select("id, name, cover_item_id, sort_order").order("sort_order").order("id").then((r) => answer(r, "menu_categories")),
    supabase.from("menu_items").select("id, category_id, name, note, price, photo_path, is_available, has_add_ons, track_stock, stock_left, stock_per_order, low_stock_at, popular_rank, sort_order").order("sort_order").order("id").then((r) => answer(r, "menu_items")),
    supabase.from("menu_add_on_rules").select("category_id, add_on_item_id, sort_order").order("sort_order").then((r) => answer(r, "menu_add_on_rules")),
    supabase.from("menu_item_add_ons").select("item_id, add_on_item_id, price, sort_order").order("sort_order").then((r) => answer(r, "menu_item_add_ons")),
    // every column, so the site keeps working before 010_removed-tables.sql has been run (no removed_tables yet)
    supabase.from("cafe_settings").select("*").maybeSingle().then((r) => answer(r, "cafe_settings")),
    supabase.from("order_offers").select("min_subtotal, percent_off").eq("is_active", true).order("min_subtotal").then((r) => answer(r, "order_offers")),
    supabase.from("wheel_prizes").select("name, photo_item_id, is_active").order("sort_order").order("name").then((r) => answer(r, "wheel_prizes")),
    readRewards(supabase),
  ]);
  if (!settings) throw new Error("cafe_settings is empty. Run npm run supabase:seed-menu.");

  const categoryOrder = new Map(categoryRows.map((c, i) => [c.id, i]));
  const items = itemRows
    .filter((i) => i.is_available && categoryOrder.has(i.category_id))
    .sort((a, b) => categoryOrder.get(a.category_id) - categoryOrder.get(b.category_id) || a.sort_order - b.sort_order)
    .map((i) => ({ id: i.id, cat: i.category_id, name: i.name, desc: i.note, price: i.price, img: i.photo_path || `menu/${i.id}.jpg`,
      ...(i.has_add_ons === false ? { noAddOns: true } : {}), // add-ons switched off for this item (migration 011)
      ...stockOf(i) }));
  if (!items.length) throw new Error("menu_items has nothing on sale. Run npm run supabase:seed-menu, or mark items available.");
  const onSale = new Set(items.map((i) => i.id));

  // a category shows only if something in it is on sale; its picture falls back to its first item
  const categories = categoryRows
    .map((c) => {
      const first = items.find((i) => i.cat === c.id);
      return first && [c.id, c.name, onSale.has(c.cover_item_id) ? c.cover_item_id : first.id];
    })
    .filter(Boolean);

  const addOns = {};
  for (const rule of addOnRows) (addOns[rule.category_id] ||= []).push(rule.add_on_item_id);
  // each item's own add-ons and its own price for one, if any (015_item-add-ons.sql): { latte: [["ice-cream", null], …] }.
  // While that table is still empty (a fresh database), null: the site falls back to the category lists above.
  const itemAddOns = itemAddOnRows.length ? {} : null;
  for (const row of itemAddOnRows) (itemAddOns[row.item_id] ||= []).push([row.add_on_item_id, row.price]);

  const popular = itemRows
    .filter((i) => i.popular_rank && onSale.has(i.id))
    .sort((a, b) => a.popular_rank - b.popular_rank)
    .map((i) => i.id);

  return {
    categories, items, addOns, itemAddOns, popular,
    rules: {
      tables: settings.table_count, removedTables: settings.removed_tables || [], starsNeeded: settings.stars_needed,
      drinkMinOrder: settings.drink_min_order, starMinOrder: settings.star_min_order,
      // the gold reward's two levels, smallest first (supabase/migrations/006_drink-stars.sql)
      rewardTiers: [[settings.reward_low_min, settings.reward_low_percent], [settings.reward_high_min, settings.reward_high_percent]],
      spinMinOrder: settings.spin_min_order, wheelIsOn: settings.wheel_is_on,
      chargesOn: "gst_number" in settings, // GST and the service charge: from when 033_gst-and-daily-bills.sql is run
      webOrdering: settings.web_ordering !== false, // off: orders only from a table's QR (027_qr-ordering.sql)
      orderingArea: settings.ordering_area_on === true, // on: orders only from near the café, so the page asks for the location (034_ordering-area.sql)
    },
    // the café's contact details for the customer site (Settings in the admin, 024_staff-settings-refunds.sql); null before 024
    cafe: settings.cafe_name ? { name: settings.cafe_name, phone: settings.cafe_phone, address: settings.cafe_address, mapsLink: settings.maps_link, gstNumber: settings.gst_number || "" } : null,
    offers: offerRows.map((o) => [o.min_subtotal, o.percent_off]),
    prizes: prizeRows.filter((p) => p.is_active && p.photo_item_id).map((p) => p.name), // no photo_item_id: its product was deleted, so it's off the wheel
    prizePhotos: Object.fromEntries(prizeRows.filter((p) => p.photo_item_id).map((p) => [p.name, p.photo_item_id])), // old prizes too, for old orders
    rewards, // the rewards and what their tosses and spins can give (Offers > Rewards in the admin)
  };
}
