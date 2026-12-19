/* The menu as the admin sees and changes it, straight from Supabase (menu_categories, menu_items, menu_item_add_ons).
   The customer site picks changes up within 30 seconds (server/api.js keeps a 30-second copy).
   Sold-out items stay here, so they can be switched back on. */
import { useCallback, useEffect, useState } from "react";
import { AdminRequestError, adminRead, adminReadAll, adminSave, needAdminSupabase, problemMessage } from "../supabase/adminSupabaseRequests";
import { photoSrc } from "../../menu-data.js";

/* One add-on on a product. price null = the add-on's usual price; a number = this product's own price for it. */
export type ItemAddOn = { addOnId: string; price: number | null };
/* The menu category whose items are the add-ons (Whipped Cream, Ice Cream, Extra Cheese …) */
export const ADD_ON_CATEGORY_ID = "add-ons";

export type AdminMenuItem = {
  id: string;
  name: string;
  productCode: string | null; // SC-001 …, made by the database for every item and never changed (017_product-codes.sql); null until a new item is saved
  categoryId: string;
  note: string;              // shown under the name on the site, e.g. "Chef special" or "20 min"
  price: number;
  photo: string | null;      // path under public/images, e.g. "menu/latte.jpg"
  isAvailable: boolean;
  hasAddOns: boolean;        // false = add-ons switched off for this item; its list below is kept for later
  stock: ItemStock;          // 018_product-stock.sql
  addOns: ItemAddOn[];       // this item's own add-ons, in the order customers see them (015_item-add-ons.sql)
  popularRank: number | null; // 1–4 = shown under "Popular drinks" on the home page
  sortOrder: number;
};
export type MenuCategory = { id: string; label: string };

/* ---------- stock (018_product-stock.sql) ---------- */
/* isTracked off = no stock kept (Available / Sold out by hand). left, perOrder and lowAt are in the unit. */
export type StockUnit = "l" | "kg" | "g" | "mg" | "piece" | "packet";
export type ItemStock = { isTracked: boolean; unit: StockUnit; left: number; perOrder: number; lowAt: number };
export const STOCK_UNITS: { id: StockUnit; label: string; short: string; one: string; many: string; isWhole: boolean }[] = [
  { id: "l", label: "Litres (L)", short: "L", one: "litre", many: "litres", isWhole: false },
  { id: "kg", label: "Kilograms (kg)", short: "kg", one: "kilogram", many: "kilograms", isWhole: false },
  { id: "g", label: "Grams (g)", short: "g", one: "gram", many: "grams", isWhole: false },
  { id: "mg", label: "Milligrams (mg)", short: "mg", one: "milligram", many: "milligrams", isWhole: false },
  { id: "piece", label: "Pieces (single items)", short: "pcs", one: "piece", many: "pieces", isWhole: true },
  { id: "packet", label: "Packets", short: "pkts", one: "packet", many: "packets", isWhole: true },
];
export const NO_STOCK: ItemStock = { isTracked: false, unit: "piece", left: 0, perOrder: 1, lowAt: 0 };
export const stockUnitOf = (unit: StockUnit) => STOCK_UNITS.find((choice) => choice.id === unit) ?? STOCK_UNITS[4];
/* "3 litres", "1 litre", "0.25 kilograms", "12 packets" */
export const stockAmountText = (amount: number, unit: StockUnit) => {
  const choice = stockUnitOf(unit);
  return `${amount.toLocaleString("en-IN", { maximumFractionDigits: 3 })} ${amount === 1 ? choice.one : choice.many}`;
};
/* how many more orders the stock is enough for, and whether it is in stock, low or out (null when not tracked) */
export const ordersLeftOf = (stock: ItemStock) => Math.max(0, Math.floor(stock.left / stock.perOrder + 1e-9));
export type StockState = "in-stock" | "low-stock" | "out-of-stock";
export const stockStateOf = (stock: ItemStock): StockState | null =>
  !stock.isTracked ? null : ordersLeftOf(stock) === 0 ? "out-of-stock" : stock.left <= stock.lowAt ? "low-stock" : "in-stock";
export type MenuData = {
  items: AdminMenuItem[];
  categories: MenuCategory[];
  addOnDefaultsByCategory: Record<string, string[]>; // category id -> add-on ids a NEW item there starts with (menu_add_on_rules)
};
/* Add-on changes made inside one Edit item popup, saved together with the item */
export type AddOnChanges = {
  created: { id: string; name: string; price: number }[];                  // brand-new add-ons
  edited: { id: string; name: string; everywherePrice: number | null }[];  // name for every product; price too when "every product" was ticked
  addedToEveryProduct?: string[];                                          // add-on ids where "add this add-on to every product" was ticked
  isAddOnSwitchForEveryProduct?: boolean;                                  // "turn add-ons on/off for every product" was ticked
};
export type MenuDataState = { status: "loading" } | { status: "problem"; message: string } | { status: "ready"; menu: MenuData };

// Drinks can be chosen for "Popular drinks" on the home page
export const DRINK_CATEGORY_IDS = ["hot-coffee", "iced-coffee", "frappes", "matcha", "shakes", "mocktails", "tea"];
export const POPULAR_DRINK_SLOTS = 4;

export const idFromName = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
/* The photo the customer site shows: the saved one, or menu/<id>.jpg when none is saved (server/supabase-menu.js does the same) */
export const sitePhotoPath = (item: AdminMenuItem) => item.photo || `menu/${item.id}.jpg`;
/* The address to show it from: a photo uploaded in the admin is already a full https link (Supabase Storage,
   016_menu-photos-storage.sql); the others are files under public/images */
export const isUploadedPhoto = (photo: string | null) => Boolean(photo && /^https:\/\//.test(photo));
export const menuPhotoSrc = (item: AdminMenuItem) => (isUploadedPhoto(item.photo) ? item.photo! : photoSrc(sitePhotoPath(item)));

/* ---------- uploaded photos (Supabase Storage bucket "menu-photos") ---------- */
export const MENU_PHOTO_BUCKET = "menu-photos";
const PHOTO_UPLOAD_PROBLEM = "The photo could not be uploaded. Check the internet and try again.";

/* Puts a finished WebP photo in the bucket under a new name (so no old copy is ever shown) and gives back its https link */
async function uploadMenuPhoto(itemId: string, photo: Blob): Promise<string> {
  const storage = needAdminSupabase().storage.from(MENU_PHOTO_BUCKET);
  const fileName = `${itemId}-${Date.now()}.webp`;
  const { error } = await storage.upload(fileName, photo, { contentType: "image/webp", cacheControl: "31536000", upsert: false });
  if (error) throw new AdminRequestError(/row-level security|unauthorized|403/i.test(error.message) ? "Only owners and managers can change photos." : PHOTO_UPLOAD_PROBLEM);
  return storage.getPublicUrl(fileName).data.publicUrl;
}

/* Removes an uploaded photo nobody uses any more; photos under public/images are left alone */
async function removeUploadedPhoto(photo: string | null) {
  if (!isUploadedPhoto(photo)) return;
  const fileName = decodeURIComponent(photo!.split(`/${MENU_PHOTO_BUCKET}/`)[1] ?? "");
  if (!fileName) return;
  const { error } = await needAdminSupabase().storage.from(MENU_PHOTO_BUCKET).remove([fileName]);
  if (error) console.warn(`[menu] old photo ${fileName} was not removed:`, error.message); // the item is saved; only a spare file is left
}

export async function readMenu(): Promise<MenuData> {
  const supabase = needAdminSupabase();
  const [categoryRows, itemRows, addOnRuleRows, itemAddOnRows] = await Promise.all([
    adminRead(supabase.from("menu_categories").select("id, name, sort_order").order("sort_order").order("id")),
    adminRead(supabase.from("menu_items").select("id, product_code, category_id, name, note, price, photo_path, is_available, has_add_ons, track_stock, stock_unit, stock_left, stock_per_order, low_stock_at, popular_rank, sort_order").order("sort_order").order("id")),
    adminRead(supabase.from("menu_add_on_rules").select("category_id, add_on_item_id, sort_order").order("sort_order")),
    adminReadAll((from, to) => supabase.from("menu_item_add_ons").select("item_id, add_on_item_id, price, sort_order").order("item_id").order("sort_order").range(from, to)),
  ]);
  const addOnDefaultsByCategory: Record<string, string[]> = {};
  for (const rule of addOnRuleRows) (addOnDefaultsByCategory[rule.category_id] ||= []).push(rule.add_on_item_id);
  // each item's own list; a fresh database with no lists yet shows the category ones, like the site does
  const ownAddOns = new Map<string, ItemAddOn[]>();
  for (const row of itemAddOnRows) ownAddOns.set(row.item_id, [...(ownAddOns.get(row.item_id) ?? []), { addOnId: row.add_on_item_id, price: row.price }]);
  const addOnsOf = (itemId: string, categoryId: string): ItemAddOn[] => itemAddOnRows.length
    ? ownAddOns.get(itemId) ?? []
    : (addOnDefaultsByCategory[categoryId] ?? []).filter((addOnId) => addOnId !== itemId).map((addOnId) => ({ addOnId, price: null }));
  const categories = categoryRows.map((row) => ({ id: row.id as string, label: row.name as string }));
  const categoryPlace = new Map(categories.map((category, place) => [category.id, place]));
  const items = itemRows
    .map((row): AdminMenuItem => ({
      id: row.id, name: row.name, productCode: row.product_code, categoryId: row.category_id, note: row.note, price: row.price, photo: row.photo_path,
      isAvailable: row.is_available, hasAddOns: row.has_add_ons !== false, addOns: addOnsOf(row.id, row.category_id),
      stock: { isTracked: row.track_stock, unit: row.stock_unit, left: Number(row.stock_left), perOrder: Number(row.stock_per_order), lowAt: Number(row.low_stock_at) },
      popularRank: row.popular_rank, sortOrder: row.sort_order,
    }))
    .sort((a, b) => (categoryPlace.get(a.categoryId) ?? 999) - (categoryPlace.get(b.categoryId) ?? 999) || a.sortOrder - b.sortOrder);
  return { items, categories, addOnDefaultsByCategory };
}

/* Loads the menu once; reload() fetches it again after a change, keeping the old one on screen meanwhile */
export function useMenuData() {
  const [state, setState] = useState<MenuDataState>({ status: "loading" });
  const reload = useCallback(async () => {
    try { setState({ status: "ready", menu: await readMenu() }); }
    catch (problem) { setState((current) => (current.status === "ready" ? current : { status: "problem", message: problemMessage(problem) })); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  return { state, reload };
}

/* ---------- changes (each one throws AdminRequestError with a message for the toast) ---------- */

const ITEM_MESSAGES = { "23505": "An item with this name is already on the menu." };

/* A new item goes to the end of its category; an item moved to another category goes to the end of that one.
   Saves in this order: new add-ons, edits to add-ons, the item, then the item's add-on list (it points at all of them). */
export async function saveMenuItem(
  item: AdminMenuItem, isNew: boolean, allItems: AdminMenuItem[],
  addOnChanges: AddOnChanges = { created: [], edited: [] },
  newPhoto: Blob | null = null, // a WebP photo made in the photo editor, uploaded just before the item is saved
) {
  const supabase = needAdminSupabase();

  // 1. brand-new add-ons go to the end of the Add-ons category, on sale straight away
  const lastAddOn = Math.max(0, ...allItems.filter((existing) => existing.categoryId === ADD_ON_CATEGORY_ID).map((existing) => existing.sortOrder));
  for (const [place, addOn] of addOnChanges.created.entries()) {
    await adminSave(supabase.from("menu_items").insert({
      id: addOn.id, category_id: ADD_ON_CATEGORY_ID, name: addOn.name, note: "", price: addOn.price, is_available: true, sort_order: lastAddOn + 10 * (place + 1),
    }).select("id"), { mustChangeRows: true, messages: { "23505": `An add-on called ${addOn.name} is already on the menu.` } });
  }
  // 2. edited add-ons: the name always changes everywhere; the price only when "every product" was ticked,
  //    and then no product keeps its own price for it any more
  for (const addOn of addOnChanges.edited) {
    const change = addOn.everywherePrice === null ? { name: addOn.name } : { name: addOn.name, price: addOn.everywherePrice };
    await adminSave(supabase.from("menu_items").update(change).eq("id", addOn.id).select("id"), { mustChangeRows: true, messages: ITEM_MESSAGES });
    if (addOn.everywherePrice !== null) await adminSave(supabase.from("menu_item_add_ons").update({ price: null }).eq("add_on_item_id", addOn.id).select("item_id"));
  }

  const before = allItems.find((existing) => existing.id === item.id);
  const lastInCategory = Math.max(0, ...allItems.filter((existing) => existing.categoryId === item.categoryId).map((existing) => existing.sortOrder));
  const sortOrder = isNew || before?.categoryId !== item.categoryId ? lastInCategory + 10 : item.sortOrder;
  // 3. the item itself, with the new photo's link when one was made (uploaded first; taken back out if the save fails)
  const newPhotoLink = newPhoto ? await uploadMenuPhoto(item.id, newPhoto) : null;
  const row = {
    category_id: item.categoryId, name: item.name, note: item.note, price: item.price, is_available: item.isAvailable, has_add_ons: item.hasAddOns, sort_order: sortOrder,
    track_stock: item.stock.isTracked, stock_unit: item.stock.unit, stock_per_order: item.stock.perOrder, low_stock_at: item.stock.lowAt,
    // stock left is sent only when it was changed here, so orders placed while the popup was open still count
    ...(isNew || before?.stock.left !== item.stock.left || before?.stock.unit !== item.stock.unit ? { stock_left: item.stock.left } : {}),
    ...(newPhotoLink ? { photo_path: newPhotoLink } : {}),
  };
  try {
    if (isNew) {
      await adminSave(supabase.from("menu_items").insert({ id: item.id, photo_path: item.photo, ...row }).select("id"), { mustChangeRows: true, messages: ITEM_MESSAGES });
    } else {
      await adminSave(supabase.from("menu_items").update(row).eq("id", item.id).select("id"), { mustChangeRows: true, messages: ITEM_MESSAGES });
    }
  } catch (problem) {
    await removeUploadedPhoto(newPhotoLink);
    throw problem;
  }
  if (newPhotoLink) await removeUploadedPhoto(before?.photo ?? null); // the photo it replaced, if that was an uploaded one

  // 4. the item's own add-on list, replaced as a whole (add-ons themselves have none)
  if (item.categoryId === ADD_ON_CATEGORY_ID) return;
  await adminSave(supabase.from("menu_item_add_ons").delete().eq("item_id", item.id).select("item_id"));
  if (item.addOns.length) {
    await adminSave(supabase.from("menu_item_add_ons").insert(
      item.addOns.map((addOn, place) => ({ item_id: item.id, add_on_item_id: addOn.addOnId, price: addOn.price, sort_order: (place + 1) * 10 })),
    ).select("item_id"), { mustChangeRows: true });
  }

  // 5. "add this add-on to every product": every other product on the menu (not add-ons) that doesn't have it yet gets it
  //    last, at its usual price (products that already have it keep their own price and place)
  for (const addOnId of addOnChanges.addedToEveryProduct ?? []) {
    const newRows = allItems
      .filter((other) => other.categoryId !== ADD_ON_CATEGORY_ID && other.id !== item.id && other.id !== addOnId && !other.addOns.some((addOn) => addOn.addOnId === addOnId))
      .map((other) => ({ item_id: other.id, add_on_item_id: addOnId, price: null, sort_order: (other.addOns.length + 1) * 10 }));
    if (newRows.length) await adminSave(supabase.from("menu_item_add_ons").insert(newRows).select("item_id"), { mustChangeRows: true });
  }

  // 6. "turn add-ons on/off for every product": every product on the menu (not add-ons) gets this item's switch;
  //    their add-on lists are kept as they are
  if (addOnChanges.isAddOnSwitchForEveryProduct && item.categoryId !== ADD_ON_CATEGORY_ID) {
    const changing = allItems.filter((other) => other.categoryId !== ADD_ON_CATEGORY_ID && other.id !== item.id && other.hasAddOns !== item.hasAddOns);
    if (changing.length) await adminSave(supabase.from("menu_items").update({ has_add_ons: item.hasAddOns })
      .in("id", changing.map((other) => other.id)).select("id"), { mustChangeRows: true });
  }
}

export async function setMenuItemAvailability(itemId: string, isAvailable: boolean) {
  await adminSave(needAdminSupabase().from("menu_items").update({ is_available: isAvailable }).eq("id", itemId).select("id"), { mustChangeRows: true });
}

/* Past orders keep their own copy of the name and price, so removing an item doesn't change them */
export async function removeMenuItem(itemId: string) {
  await adminSave(needAdminSupabase().from("menu_items").delete().eq("id", itemId).select("id"), { mustChangeRows: true });
}

/* Saves the popular drinks in this order (1, 2, 3 …). Clears the old numbers first, because two items can't share one. */
export async function savePopularDrinks(itemIds: string[]) {
  const supabase = needAdminSupabase();
  await adminSave(supabase.from("menu_items").update({ popular_rank: null }).not("popular_rank", "is", null).select("id"));
  for (const [place, itemId] of itemIds.entries()) {
    await adminSave(supabase.from("menu_items").update({ popular_rank: place + 1 }).eq("id", itemId).select("id"), { mustChangeRows: true });
  }
}
