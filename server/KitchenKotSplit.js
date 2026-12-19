/* Which part of an order each printer prints (kot_printers.prints, 038_bot-and-kot-printers.sql):
   "drinks" = the beverages (BOT), "food" = everything else (KOT), "all" = the whole order. */
import { DRINK_CATS } from "../menu-data.js";

export const partsOf = (prints) => (prints === "drinks" || prints === "food" ? [prints] : ["drinks", "food"]);
export const partsName = (parts) => (parts.length === 1 ? parts[0] : "all");

/* What each printer that is on has to print. Beverages or food that no printer is set to print go to all of them,
   so nothing is missed while a printer is switched off. Gives a Map of printer id to parts */
export function sharePrinting(printers) {
  const nobodyPrints = ["drinks", "food"].filter((part) => !printers.some((p) => partsOf(p.prints).includes(part)));
  return new Map(printers.map((p) => [p.id, ["drinks", "food"].filter((part) => partsOf(p.prints).includes(part) || nobodyPrints.includes(part))]));
}

/* Only these parts of a ticket's order, or null when it has none of them. An add-on ("<dish id>~<add-on id>") goes with its
   dish. categoryOf: menu item id to its menu section; an item in none of the beverage sections counts as food. */
export function orderPart(order, parts, categoryOf) {
  if (parts.length === 2) return order;
  const drinks = parts[0] === "drinks";
  const part = {
    ...order,
    items: order.items.filter((i) => DRINK_CATS.includes(categoryOf.get(String(i.id).split("~")[0])) === drinks),
    freeDrink: drinks ? order.freeDrink : null, freeDessert: drinks ? null : order.freeDessert,
    prize: drinks ? null : order.prize, // the wheel's treats are all food
  };
  return part.items.length || part.freeDrink || part.freeDessert || part.prize ? part : null;
}
