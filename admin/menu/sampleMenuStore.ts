/* The menu as the admin edits it: starts from the real menu in menu-data.js (137 items, 18 categories).
   Changes stay while the admin is open; saving them for the customer site comes with Supabase. */
import { CATEGORIES, MENU, POPULAR } from "../../menu-data.js";
import { createSampleStore } from "../sample-data/sampleStore";

export type AdminMenuItem = {
  id: string;
  name: string;
  categoryId: string;
  note: string;        // shown under the name on her site, e.g. "Chef special" or "20 min"
  price: number;
  photo: string | null; // path under public/images, e.g. "menu/latte.jpg"
  isAvailable: boolean;
};

export const MENU_CATEGORIES = CATEGORIES.map(([id, label]) => ({ id: String(id), label: String(label) }));
export const categoryLabel = (categoryId: string) => MENU_CATEGORIES.find((category) => category.id === categoryId)?.label ?? categoryId;
// Drinks can be chosen for "Popular drinks" on the home page
export const DRINK_CATEGORY_IDS = ["hot-coffee", "iced-coffee", "frappes", "matcha", "shakes", "mocktails", "tea"];

// A few sold out, so the "Sold out" view has something in the sample
const SAMPLE_SOLD_OUT = ["mediterranean-croissant", "biscoff-cheesecake", "sourdough-bread"];

export const sampleMenuStore = createSampleStore(() => ({
  items: MENU.map((item): AdminMenuItem => ({
    id: item.id, name: String(item.name), categoryId: item.cat, note: String(item.desc ?? ""),
    price: Number(item.price), photo: item.img, isAvailable: !SAMPLE_SOLD_OUT.includes(item.id),
  })),
  popularIds: [...POPULAR] as string[],
}));
