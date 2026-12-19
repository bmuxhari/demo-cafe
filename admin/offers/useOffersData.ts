/* Offers, straight from Supabase: bill offers (order_offers), the rewards (reward_rules and reward_prizes, 040_rewards.sql),
   and this month's real orders for the numbers at the top.
   The customer site picks changes up within 30 seconds (server/api.js keeps a 30-second copy). */
import { useCallback, useEffect, useState } from "react";
import { stockStateOf } from "../menu/useMenuData";
import { AdminRequestError, adminRead, adminSave, needAdminSupabase, problemMessage } from "../supabase/adminSupabaseRequests";

export type BillOffer = { id: number | null; minSpend: number; percent: number; isOn: boolean }; // id null = new

/* The rewards. Each order earns one star, for the reward its food and drink total (before any discount) falls in.
   starsNeeded stars within validMonths of the first one, and the next order in the same range gets a coin toss or a spin,
   in the cart before ordering, for one of its prizes. spinMin: on reward orders below it, percentOff instead of a spin.
   The reward "first" is the first-order offer: a customer's first order of minSpend or more chooses percentOff or a spin. */
export const FIRST_ORDER = "first";
/* The reward "big" is the big order offer (047_big-order-offer.sql): every order of minSpend or more, in offer hours,
   chooses percentOff or a spin, and earns its star as well. A ready Reward 1999 is used instead of it. */
export const BIG_ORDER = "big";
export const isChoiceOffer = (id: string) => id === FIRST_ORDER || id === BIG_ORDER;
/* the name staff see: "First order offer", "Big order offer", or the reward's own name */
export const offerName = (rule: { id: string; name: string }) => (rule.id === FIRST_ORDER ? "First order offer" : rule.id === BIG_ORDER ? "Big order offer" : rule.name);
export type RewardPrizeKind = "item" | "pick" | "percent";
/* item: that item free; pick: the customer picks one of itemIds, or of the menu section categoryId; percent: money off the bill */
export type RewardPrize = { id: number | null; kind: RewardPrizeKind; label: string; itemIds: string[]; categoryId: string | null; percent: number | null }; // id null = new
export type RewardRule = {
  id: string; name: string; minSpend: number; maxSpend: number | null; starsNeeded: number; validMonths: number;
  play: "toss" | "spin"; spinMin: number | null; percentOff: number; isOn: boolean; prizes: RewardPrize[];
  /* "Always win" (042_reward-always-win.sql): the prize every toss or spin lands on, or null for random.
     canFix false: 042 hasn't been run yet. fixedAt: on saving, the place in prizes of the one to fix (new prizes have no id yet) */
  fixedPrizeId: number | null; canFix: boolean; fixedAt?: number | null;
  /* money off as well as the spin, on reward orders from spinMin (043_reward-1999-bonus.sql; Reward 1999: 50%).
     canBonus false: 043 hasn't been run yet */
  spinPercentOff: number; canBonus: boolean;
};
/* a product from Menu & pricing, to choose as a prize. isInStock false = marked sold out, or its stock has run out:
   it isn't won while it's out (the toss or spin leaves it out until it's back) */
export type MenuProduct = { id: string; name: string; categoryId: string; categoryName: string; isInStock: boolean };
export type MenuSection = { id: string; name: string };
export type OrderForOffers = { discount: number; drinkOff: number; dessertOff: number; percent: number; usedReward: boolean; rewardRule: string | null; rewardOff: number; rewardHasItem: boolean };
export type OffersData = {
  billOffers: BillOffer[];
  rewards: RewardRule[] | null;       // null: 040_rewards.sql hasn't been run yet
  menuProducts: MenuProduct[];        // everything in Menu & pricing, in menu order
  menuSections: MenuSection[];
  ordersThisMonth: OrderForOffers[];
};
export type OffersDataState = { status: "loading" } | { status: "problem"; message: string } | { status: "ready"; offers: OffersData };

type RuleRow = { id: string; name: string; min_subtotal: number; max_subtotal: number | null; stars_needed: number; valid_months: number; play: "toss" | "spin"; spin_min: number | null; percent_off: number; is_on: boolean; sort_order: number; fixed_prize_id?: number | null; spin_percent_off?: number };
type PrizeRow = { id: number; rule_id: string; kind: RewardPrizeKind; label: string; item_ids: string[] | null; category_id: string | null; percent: number | null; sort_order: number };

/* Midnight on the 1st of this month, in India (these numbers start then) */
function monthStartInIndia() {
  const month = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 7);
  return new Date(`${month}-01T00:00:00+05:30`).toISOString();
}
const isRewardsMissing = (error: { message?: string } | null) => /reward_(rules|prizes)|schema cache|does not exist/i.test(error?.message ?? "");

export async function readOffers(): Promise<OffersData> {
  const supabase = needAdminSupabase();
  const [offerRows, orderRows, categoryRows, itemRows, ruleAnswer, prizeAnswer] = await Promise.all([
    adminRead(supabase.from("order_offers").select("id, min_subtotal, percent_off, is_active").order("min_subtotal")),
    // every column, so this works before 040_rewards.sql adds the reward ones; a cancelled order's discount was never given
    adminRead(supabase.from("orders").select("*").not("placed_at", "is", null).neq("status", "cancelled").gte("placed_at", monthStartInIndia())),
    adminRead(supabase.from("menu_categories").select("id, name").order("sort_order").order("id")),
    adminRead(supabase.from("menu_items").select("id, category_id, name, is_available, track_stock, stock_unit, stock_left, stock_per_order, low_stock_at").order("sort_order").order("id")),
    supabase.from("reward_rules").select("*").order("sort_order"),
    supabase.from("reward_prizes").select("*").order("sort_order").order("id"),
  ]);
  const missing = isRewardsMissing(ruleAnswer.error) || isRewardsMissing(prizeAnswer.error);
  if (!missing && (ruleAnswer.error || prizeAnswer.error)) throw new AdminRequestError(problemMessage(ruleAnswer.error || prizeAnswer.error));
  const prizeRows = (prizeAnswer.data ?? []) as PrizeRow[];
  return {
    billOffers: offerRows.map((row) => ({ id: row.id, minSpend: row.min_subtotal, percent: row.percent_off, isOn: row.is_active })),
    rewards: missing ? null : ((ruleAnswer.data ?? []) as RuleRow[]).map((row) => ({
      id: row.id, name: row.name, minSpend: row.min_subtotal, maxSpend: row.max_subtotal, starsNeeded: row.stars_needed, validMonths: row.valid_months,
      play: row.play, spinMin: row.spin_min, percentOff: row.percent_off, isOn: row.is_on,
      fixedPrizeId: row.fixed_prize_id ?? null, canFix: "fixed_prize_id" in row,
      spinPercentOff: row.spin_percent_off ?? 0, canBonus: "spin_percent_off" in row,
      prizes: prizeRows.filter((prize) => prize.rule_id === row.id).map((prize) => ({ id: prize.id, kind: prize.kind, label: prize.label, itemIds: prize.item_ids ?? [], categoryId: prize.category_id, percent: prize.percent })),
    })),
    menuProducts: categoryRows.flatMap((category) => itemRows.filter((item) => item.category_id === category.id)
      .map((item) => ({ id: item.id, name: item.name, categoryId: category.id, categoryName: category.name, isInStock: item.is_available && stockStateOf({ isTracked: item.track_stock, unit: item.stock_unit, left: Number(item.stock_left), perOrder: Number(item.stock_per_order), lowAt: Number(item.low_stock_at) }) !== "out-of-stock" }))),
    menuSections: categoryRows.map((category) => ({ id: category.id, name: category.name })),
    ordersThisMonth: (orderRows as Record<string, unknown>[]).map((row) => ({
      discount: Number(row.discount) || 0, drinkOff: Number(row.drink_off) || 0, dessertOff: Number(row.dessert_off) || 0, percent: Number(row.discount_percent) || 0,
      usedReward: Boolean(row.used_reward), rewardRule: (row.reward_rule as string | null) ?? null, rewardOff: Number(row.reward_off) || 0,
      rewardHasItem: Boolean((row.reward_prize as { item?: unknown } | null)?.item),
    })),
  };
}

/* Loads once; reload() fetches again after a change, keeping the old numbers on screen meanwhile */
export function useOffersData() {
  const [state, setState] = useState<OffersDataState>({ status: "loading" });
  const reload = useCallback(async () => {
    try { setState({ status: "ready", offers: await readOffers() }); }
    catch (problem) { setState((current) => (current.status === "ready" ? current : { status: "problem", message: problemMessage(problem) })); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  return { state, reload };
}

/* ---------- changes (each one throws AdminRequestError with a message for the toast) ---------- */

const OFFER_MESSAGES = { "23505": "There's already an offer from this amount." };

export async function saveBillOffer(offer: BillOffer) {
  const supabase = needAdminSupabase();
  const row = { min_subtotal: offer.minSpend, percent_off: offer.percent, is_active: offer.isOn };
  if (offer.id === null) await adminSave(supabase.from("order_offers").insert(row).select("id"), { mustChangeRows: true, messages: OFFER_MESSAGES });
  else await adminSave(supabase.from("order_offers").update(row).eq("id", offer.id).select("id"), { mustChangeRows: true, messages: OFFER_MESSAGES });
}

export async function setBillOfferOn(offerId: number, isOn: boolean) {
  await adminSave(needAdminSupabase().from("order_offers").update({ is_active: isOn }).eq("id", offerId).select("id"), { mustChangeRows: true });
}

export async function removeBillOffer(offerId: number) {
  await adminSave(needAdminSupabase().from("order_offers").delete().eq("id", offerId).select("id"), { mustChangeRows: true });
}

export async function setRewardOn(ruleId: string, isOn: boolean) {
  await adminSave(needAdminSupabase().from("reward_rules").update({ is_on: isOn, updated_at: new Date().toISOString() }).eq("id", ruleId).select("id"), { mustChangeRows: true });
}

/* A reward's rules, then its prizes: the ones listed are kept or added in this order, the others removed.
   A customer who has already won a prize keeps it (their card keeps a copy), even if it is removed here. */
export async function saveReward(rule: RewardRule, before: RewardRule) {
  const supabase = needAdminSupabase();
  await adminSave(supabase.from("reward_rules").update({
    name: rule.name, min_subtotal: rule.minSpend, max_subtotal: rule.maxSpend, stars_needed: rule.starsNeeded, valid_months: rule.validMonths,
    play: rule.play, spin_min: rule.spinMin, percent_off: rule.percentOff, is_on: rule.isOn, updated_at: new Date().toISOString(),
    ...(rule.canBonus ? { spin_percent_off: rule.spinPercentOff } : {}),
  }).eq("id", rule.id).select("id"), { mustChangeRows: true });
  const kept = new Set(rule.prizes.map((prize) => prize.id).filter((id): id is number => id !== null));
  const gone = before.prizes.map((prize) => prize.id).filter((id): id is number => id !== null && !kept.has(id));
  if (gone.length) await adminSave(supabase.from("reward_prizes").delete().in("id", gone).select("id"), { mustChangeRows: true });
  const ids: number[] = [];
  for (const [place, prize] of rule.prizes.entries()) {
    const row = { rule_id: rule.id, kind: prize.kind, label: prize.label, item_ids: prize.kind === "percent" ? [] : prize.itemIds, category_id: prize.kind === "pick" ? prize.categoryId : null, percent: prize.kind === "percent" ? prize.percent : null, sort_order: (place + 1) * 10, is_on: true };
    const saved = prize.id === null
      ? await adminSave(supabase.from("reward_prizes").insert(row).select("id"), { mustChangeRows: true })
      : await adminSave(supabase.from("reward_prizes").update(row).eq("id", prize.id).select("id"), { mustChangeRows: true });
    ids.push((saved as { id: number }[])[0].id);
  }
  // "Always win": set once its prize has an id
  if (rule.canFix) {
    const fixed = rule.fixedAt == null ? null : ids[rule.fixedAt] ?? null;
    await adminSave(supabase.from("reward_rules").update({ fixed_prize_id: fixed }).eq("id", rule.id).select("id"), { mustChangeRows: true });
  }
}
