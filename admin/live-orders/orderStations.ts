/* BOT or KOT for each item of an order: beverages are made at the bar (BOT), everything else in the kitchen (KOT).
   It is the same split the print helper uses for the tickets (server/KitchenKotSplit.js): an item in one of the beverage
   sections of the menu is BOT, and an add-on ("<dish id>~<add-on id>") goes with its dish.
   The menu sections come from menu-data.js straight away, then from Supabase (menu_items), for dishes added in the admin. */
import { useEffect, useState } from "react";
import { DRINK_CATS, MENU } from "../../menu-data.js";
import { adminSupabase } from "../supabase/adminSupabaseClient";

export type Station = "BOT" | "KOT";
export const STATIONS: Station[] = ["BOT", "KOT"];
export const stationName = (station: Station) => (station === "BOT" ? "Beverages" : "Kitchen");

let sectionOf = new Map<string, string>(MENU.map((item: { id: string; cat: string }) => [item.id, item.cat]));
let reading: Promise<void> | null = null;

// the menu sections from Supabase, read once; if it can't be read, menu-data.js is used
function readSections(): Promise<void> {
  reading ||= (async () => {
    if (!adminSupabase) return;
    const { data, error } = await adminSupabase.from("menu_items").select("id, category_id");
    if (error || !data) return;
    sectionOf = new Map([...sectionOf, ...(data as { id: string; category_id: string }[]).map((row): [string, string] => [row.id, row.category_id])]);
  })().catch(() => {});
  return reading;
}

export const stationOf = (itemId: string): Station =>
  DRINK_CATS.includes(sectionOf.get(String(itemId).split("~")[0]) ?? "") ? "BOT" : "KOT";

/* An order's items under BOT and KOT, in the order they were added; a station with none of them is left out */
export const itemsByStation = <Item extends { id: string }>(items: Item[]) =>
  STATIONS.map((station) => ({ station, items: items.filter((item) => stationOf(item.id) === station) })).filter((group) => group.items.length);

/* The ticket name for an order's number: "BOT" when it is all beverages, "KOT" when it is all food, "BOT/KOT" for both.
   Both tickets of an order carry the same number (from 1 each day) */
export const ticketName = (items: { id: string }[]) => itemsByStation(items).map((group) => group.station).join("/") || "KOT";

/* stationOf for a component: it draws again once the menu sections from Supabase are in */
export function useStationOf() {
  const [, setReadCount] = useState(0);
  useEffect(() => {
    let isOn = true;
    void readSections().then(() => { if (isOn) setReadCount((count) => count + 1); });
    return () => { isOn = false; };
  }, []);
  return stationOf;
}
