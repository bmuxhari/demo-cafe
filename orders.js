import { api } from "./api-client.js";
import { loadMenu } from "./menu-loader.js";
import { paintCart, paintProfile, buyButton, smooth } from "./header.js";
import { openTodaysSpecial, TODAYS_SPECIAL } from "./todays-special.js";
import { openNotice } from "./site-notice.js";
import { AWAY, checkArea, checkAreaQuietly, isAreaProblem } from "./ordering-area.js";
import { photoSrc, sectionPhoto, SECTION_PHOTO_MISSING, MENU, menuNow, CATEGORIES, addOnsFor, findItem, TABLE_NUMBERS, isTable, MOST_PEOPLE, GOOGLE_REVIEW_URL, OFFERS, FIRST_ORDER, BIG_ORDER, isChoiceOffer, bigOffer, rewardRule, starRewards, firstOffer, rewardFor, rangeText, rewardCard, lastDay, rewardEnds, prizeChoices, prizeSlots, ORDER_NEWS, priceOrder, getCart, saveCart, claimCart, emptyCart, applyMenu, isOutOfStock, mostYouCanOrder, stockNote, SPECIALS, SPECIALS_DAYS, SPECIALS_HOURS, specialsOn, specialItems, priceNow, WEEKEND_OFFERS, offersOn, WEB_ORDERING, tablePass, saveTablePass, canOrderHere, isAway, setAway, ORDERING_AREA_ON, CHARGES, CHARGES_ON, CAFE } from "./menu-data.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const rs = (n) => "₹" + Number(n).toLocaleString("en-IN");
/* a photo uploaded in the admin is a full https link (Supabase Storage); the others are files under public/images */
const app = $("#app");
/* the customer's choices in the cart for a reward: { pick: the free item picked, first: "percent" or "spin" on the first order,
   skip: a ready reward kept for later ("Not now") } */
const readChoice = () => { try { return JSON.parse(sessionStorage.getItem("kaapi-reward")) || {}; } catch { return {}; } };
const saveChoice = () => { try { sessionStorage.setItem("kaapi-reward", JSON.stringify(state.choice)); } catch {} };
const state = { user: null, table: 0, people: 0, view: "", login: null, draft: null, order: null, orders: [], history: [], choice: readChoice(), cart: getCart(), next: "", fromCart: false, cat: "", dish: "", inUse: [] }; // cat, dish: the part of the menu, or the dish, to open it at; inUse: tables other customers are at
let poll, tick;

/* ================= Talking to the server ================= */
async function call(path, body) {
  try { return await api(path, body); } catch (e) {
    if (e.status === 401 && state.user) { state.user = null; go("login"); }
    throw e;
  }
}
let toastT;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg; t.classList.add("show");
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), 3200);
}

/* ================= Pieces ================= */
const STEPS = [["login", "Log in"], ["tables", "Table"], ["menu", "Menu"], ["status", "Order placed"]];
function steps() {
  const at = STEPS.findIndex(([v]) => v === state.view);
  return `<ol class="steps" aria-label="Order steps">${STEPS.map(([, l], i) => `<li class="${i < at ? "done" : i === at ? "now" : ""}" ${i === at ? 'aria-current="step"' : ""}><span>${i < at ? '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>' : i + 1}</span>${l}</li>`).join("")}</ol>`;
}
const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z"/></svg>';
const COOKIE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 12A8.5 8.5 0 1 1 12 3.5a3 3 0 0 0 3.5 3.5 3 3 0 0 0 5 5z"/><path class="cookie__chips" d="M8.5 9.5h.01M8 14.5h.01M12.5 16h.01M12 11.5h.01M16 15h.01"/></svg>';
const CUP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 9h12v4.5a5.5 5.5 0 0 1-5.5 5.5h-1a5.5 5.5 0 0 1-5.5-5.5z"/><path class="cup__handle" d="M16.5 10.5h1.2a2.6 2.6 0 0 1 0 5.2h-1.6M8 3.5c-.6.8.6 1.6 0 2.6M11.5 3.5c-.6.8.6 1.6 0 2.6"/></svg>';
/* The rewards (menu-data.js REWARDS, 040_rewards.sql). Each order earns a star for the reward its size falls in; with all
   its stars inside the month, the next order in that range gets a coin toss or a spin for a free item, in the cart. */
const GLASS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4.5h12l-1.5 14.6a2 2 0 0 1-2 1.9H9.5a2 2 0 0 1-2-1.9z"/><path class="cup__handle" d="M6.6 10h10.8M13.5 4.5l1.8-2.5"/></svg>';
const REWARD_ICONS = { r249: CUP, r499: GLASS, r999: COOKIE, r1999: STAR };
const iconOf = (r) => REWARD_ICONS[r.id] || STAR;
const kindOf = (r) => ([CUP, GLASS].includes(iconOf(r)) ? "drink" : "dessert");
const dmy = (ms) => new Date(ms).toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Asia/Kolkata" }); // 17/01/2027
const dayMonth = (ms) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }); // 20 Dec
const orList = (list) => (list.length > 1 ? `${list.slice(0, -1).join(", ")} or ${list.at(-1)}` : list[0] || "");
const prizeName = (p) => (p.kind === "percent" ? `${p.percent}% off` : p.label);
const prizesText = (r) => orList(r.prizes.map(prizeName));
/* a toss needs exactly two things to win; with more in stock it's a spin */
const playName = (r) => (r.play === "toss" && prizeSlots(r).length === 2 ? "coin toss" : "spin");
/* what a reward gives, in a few words */
const nth = (n) => `${n}${[11, 12, 13].includes(n % 100) ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th"}`; // 6 → "6th"
const SPIN_UPTO = 4000; // Reward 1999's 50% off + spin is shown as "between ₹3,800 and ₹4,000"
const rewardWhat = (r) => (r.spinMin != null ? `At ${nth(r.starsNeeded + 1)} order bill between ${rs(r.spinMin)} and ${rs(SPIN_UPTO)} and get flat ${r.spinPercentOff || r.percentOff}% off` : `${r.play === "toss" ? "Toss" : "Spin"}: ${prizesText(r)}`);
/* a reward card's title: "Rewards on minimum order of ₹249" */
const rewardTitle = (r) => `Rewards on minimum order of ${rs(r.min)}`;
/* what a won reward gives together: "Classic Matcha free + 50% off" */
const withBonus = (r, what) => (r?.spinPercentOff ? `${what} + ${r.spinPercentOff}% off` : what);
const cardOf = (r) => rewardCard(state.user, r.id);
/* the tables page: each reward's stars */
function starCard() {
  const rules = starRewards();
  if (!rules.length) return "";
  return `<section class="stars"><div class="stars__intro"><h2>Loyalty points</h2><p>Each reward's stars last a month from its first star.</p></div>
    ${rules.map((r) => { const c = cardOf(r), have = c.ready ? r.starsNeeded : c.stars, left = r.starsNeeded - c.stars; return `<div class="reward reward--${kindOf(r)}${c.ready ? " reward--ready" : ""}">
      <div class="reward__text"><b>${c.ready ? `${esc(r.name)} is ready` : `${left} more ${left === 1 ? "order" : "orders"} to ${esc(r.name)}`}</b><small>${c.ready ? `Your next order of ${rangeText(r)} gets a ${playName(r)}. Use it by ${dmy(lastDay(c.endsAt))}.` : `Each order of ${rangeText(r)} counts${c.startedAt ? `, till ${dmy(lastDay(c.endsAt))}` : ""}.`}</small></div>
      <ul class="reward__picks" aria-label="What you can win">${[...(r.spinMin != null ? [`${r.percentOff}% off`] : []), ...(r.spinPercentOff ? [`${r.spinPercentOff}% off from ${rs(r.spinMin ?? r.min)}`] : []), ...r.prizes.map(prizeName)].map((p) => `<li>${esc(p)}</li>`).join("")}</ul>
      <div class="stars__row" style="--n:${have}" role="img" aria-label="${have} of ${r.starsNeeded} stars">${Array.from({ length: r.starsNeeded }, (_, i) => `<span class="${i < have ? "on" : i === have ? "next" : ""}" style="--i:${i}">${iconOf(r)}</span>`).join("")}</div></div>`; }).join("")}
  </section>`;
}
/* the menu header's loyalty card: a row of stars for each reward, ending in its gift; then the rules */
function loyaltyCards() {
  const rules = starRewards();
  if (!rules.length) return "";
  // one circle per star, then the gift; the next one to get glows
  const circles = (filled, needed, icon) => Array.from({ length: needed + 1 }, (_, i) => `<span class="${i < filled ? "on" : i === filled ? "next" : ""}" style="--i:${i}">${i < needed ? icon : GIFT}</span>`).join("");
  return `<section class="lp lp--loyal" style="--n:0" aria-labelledby="loyalTitle">
    <div class="lp__head"><span class="lp__icon">${STAR}</span><div><h2 id="loyalTitle">Loyalty points</h2><p>Collect ${rules[0].starsNeeded} stars in one range within a month. Your next order in that range gets the reward.</p></div></div>
    <div class="lp__tracks lp__tracks--${rules.length}">${rules.map((r) => { const c = cardOf(r); return `<article class="lp__track${c.ready ? " lp--ready" : ""}">
        <div class="lp__row"><div><h3>${esc(rewardTitle(r))}</h3>${c.ready && c.prize ? `<p class="lp__waiting">You won ${esc(prizeName(c.prize))}</p>` : `<p>${esc(rewardWhat(r))}</p>`}</div><span class="lp__count">${c.ready ? "Ready" : `${c.stars} of ${r.starsNeeded}`}</span></div>
        <div class="lp__stars" role="img" aria-label="${c.ready ? "Reward ready" : `${c.stars} of ${r.starsNeeded} stars`}">${circles(c.ready ? r.starsNeeded : c.stars, r.starsNeeded, iconOf(r))}</div>
        <p class="lp__rule">${c.ready ? `Use it on <b>${rangeText(r)}</b> by ${dmy(lastDay(c.endsAt))}` : `1 star on orders of <b>${rangeText(r)}</b>${c.startedAt ? ` · till ${dmy(lastDay(c.endsAt))}` : ""}`}</p>
      </article>`; }).join("")}</div>
    <p class="lp__note">Each order earns one star, only in its own range. Stars and rewards last a month from your first star.</p>
  </section>`;
}
const lines = () => menuNow().filter((m) => state.cart[m.id]).flatMap((m) => [m, ...addOnsFor(m).filter((a) => state.cart[a.id])]).map((m) => ({ ...m, price: priceNow(m), qty: state.cart[m.id] }));
/* a dish's price; on special, the menu price struck through and the special price */
const priceTag = (m) => priceNow(m) !== m.price ? `<s>${rs(m.price)}</s> ${rs(priceNow(m))}` : rs(m.price);
/* "11am to 4pm" */
const hour = (h) => `${h % 12 || 12}${h < 12 ? "am" : "pm"}`;
const WEEKEND_HOURS = `${hour(WEEKEND_OFFERS.from)} to ${hour(WEEKEND_OFFERS.to)}`;
/* the right side of the menu header: the offers every order gets, money off big orders and the treat wheel */
const TAG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 12.6V4.5a1 1 0 0 1 1-1h8.1l8 8a1.4 1.4 0 0 1 0 2l-7.1 7.1a1.4 1.4 0 0 1-2 0z"/><circle cx="8.2" cy="8.2" r="1.4"/></svg>';
const GIFT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11h16v9H4zM3 7.5h18V11H3zM12 7.5V20"/><path d="M12 7.5C10.5 4 7 4 7 6s3 1.5 5 1.5c2 0 5 .5 5-1.5s-3.5-2-5 1.5"/></svg>';
function offersPanel() {
  const first = firstOffer();
  const deals = [...OFFERS.map(([min, off]) => [TAG, `${off}% off`, `on orders of ${rs(min)} and above`]),
    ...(bigOffer() ? [[GIFT, `${bigOffer().percentOff}% off or spin`, `on every order of ${rs(bigOffer().min)} and above`]] : first ? [[TAG, `${first.percentOff}% off or spin`, `on orders of above ${rs(SPIN_UPTO)}`]] : [])];
  return `<aside class="lp lp--offers" style="--n:1" aria-labelledby="offersTitle"><div class="lp__head"><span class="lp__icon">${TAG}</span><div><h2 id="offersTitle">Offers</h2><p>${offersOn() ? "On every order of the minimum amount" : `Not on right now. Today's hours are ${WEEKEND_HOURS}`}</p></div></div>
    ${deals.length ? `<ul class="deals${offersOn() ? "" : " deals--off"}">${deals.map(([icon, what, when]) => `<li><span class="deals__icon">${icon}</span><span class="deals__txt"><b>${what}</b><small>${when}</small></span></li>`).join("")}</ul><p class="lp__note deals__note"><b>Saturday and Sunday: ${WEEKEND_HOURS} only.</b> Not with a reward.</p>` : ""}</aside>`;
}
/* the parts of the menu: today's special first while it is on (its dishes show only there), then the categories */
function menuParts() {
  const today = specialItems(), items = menuNow().filter((m) => !today.includes(m));
  return [...(today.length ? [[TODAYS_SPECIAL, "Today's special", today[0].id, today]] : []), ...CATEGORIES.map(([id, l, photo]) => [id, l, photo, items.filter((m) => m.cat === id)])];
}
/* today's special and the weekend offers come on at 11am and go at 4pm without a reload; a special still in the cart goes too */
const hoursNow = () => `${specialsOn()} ${offersOn()}`;
let hoursShown = hoursNow();
setInterval(() => {
  if (hoursNow() === hoursShown) return;
  hoursShown = hoursNow();
  dropEndedSpecials();
  if (state.view === "menu" || state.view === "cart") render(); else paintCart(state.cart);
}, 30_000);
function dropEndedSpecials() {
  const had = Object.keys(state.cart).length;
  state.cart = getCart(); // leaves out what can't be ordered now
  if (Object.keys(state.cart).length < had) { saveCart(state.cart); orderKey = ""; toast(`Today's special has ended. It's ${SPECIALS_DAYS.replace("Available only", "available only")}, ${SPECIALS_HOURS}.`); }
}
function totals() {
  const items = lines();
  return { items, count: items.reduce((s, i) => s + i.qty, 0), ...priceOrder(items, state.user || {}, Date.now(), state.choice) };
}
/* what the customer gets by spending a little more, as marks on one bar: the normal offers (which an order using a
   reward doesn't get, and only in offer hours) and, for a logged-in customer, the star of each reward (Reward 249, 499,
   999, 1999), at the order size where its range starts. Each order earns one star, in its own range; a reward that is
   ready shows a gift instead, as that order uses it. Marks at the same amount share one place: "5% off" with a star. */
// the order is using the big order offer, or choosing it: the meter stays, with its mark lit
const bigTurn = (t) => t.reward?.rule === BIG_ORDER || (t.needs !== "" && t.needsRule === BIG_ORDER);
const meterOn = (t) => bigTurn(t) || (!t.usedReward && !t.needs);
function offerSteps(t) {
  return offersOn() && meterOn(t) ? OFFERS.map(([min, off]) => [min, `${off}% off`]) : [];
}
function meterSteps(t) {
  const steps = new Map(offerSteps(t).map(([min, off]) => [min, { min, off, rule: null, big: null }]));
  const at = (min) => steps.get(min) || { min, off: null, rule: null, big: null };
  if (state.user?.loyalty && meterOn(t) && !t.skipped)
    for (const r of starRewards()) steps.set(r.min, { ...at(r.min), rule: r });
  const big = bigOffer(); // the big order offer, for every order of its amount, in offer hours
  if (big && state.user?.loyalty && offersOn() && meterOn(t)) steps.set(big.min, { ...at(big.min), big });
  return [...steps.values()].sort((a, b) => a.min - b.min);
}
// "a Reward 499 star", "your Reward 499 (ready)", "5% off + a Reward 999 star", "10% off or a spin"
const stepWhat = (s) => [s.off, s.rule && (cardOf(s.rule).ready ? `your ${esc(s.rule.name)} (ready)` : `a ${esc(s.rule.name)} star`), s.big && `${s.big.percentOff}% off or a spin`].filter(Boolean).join(" + ");
function nextOffer(t) {
  if (bigTurn(t)) { // the top of the meter: its star, and the big order offer chosen (or still to choose)
    const star = t.starRule && rewardRule(t.starRule), card = star && cardOf(star);
    return [star && `${esc(star.name)} star ✓ (${Math.min(card.stars + 1, star.starsNeeded)} of ${star.starsNeeded})`,
      t.reward ? `${esc(t.reward.item ? `${t.reward.item.name} free` : `${t.percent}% off`)} ✓` : `Choose ${bigOffer()?.percentOff || 10}% off or a spin`].filter(Boolean).join(" · ");
  }
  if (t.usedReward || t.needs) return "";
  const steps = meterSteps(t), next = steps.find((s) => t.subtotal < s.min);
  // what this order gets already: its star (with the count it reaches) and its bill offer
  const star = t.starRule && rewardRule(t.starRule), card = star && cardOf(star), offer = offerSteps(t).filter(([min]) => t.subtotal >= min).pop();
  const got = [star && `${esc(star.name)} star ✓ (${Math.min(card.stars + 1, star.starsNeeded)} of ${star.starsNeeded})`, offer && `${offer[1]} ✓`].filter(Boolean).join(" · ");
  if (next) return got ? `${got} · ${rs(next.min - t.subtotal)} more for ${stepWhat(next)}` : `Add ${rs(next.min - t.subtotal)} more for ${stepWhat(next)}`;
  if (got) return offer ? `${got} · You get our best offer` : got;
  return offerSteps(t).length ? "You get our best offer" : offersOn() ? "" : `Weekend offers run from ${WEEKEND_HOURS}`;
}
/* fills up as the order grows, with evenly spaced marks, one for each amount */
let filled = 0;
function spendMeter(t) {
  const steps = meterSteps(t);
  if (!steps.length) { filled = 0; return nextOffer(t) ? `<div class="offers"><p class="offer-note">${nextOffer(t)}</p></div>` : ""; }
  // evenly spaced; with the big order mark at the end (two lines of words), the others sit a little to the left to give it room
  const n = steps.length, lastBig = steps[n - 1].big != null && n > 1;
  const x = (i) => i < 0 ? 0 : lastBig && i < n - 1 ? (i + .5) / (n + .45) : (i + .5) / n, at = steps.findIndex((s) => t.subtotal < s.min), from = at > 0 ? steps[at - 1].min : 0;
  const p = at < 0 ? 1 : x(at - 1) + (x(at) - x(at - 1)) * (t.subtotal - from) / (steps[at].min - from), was = filled;
  filled = p;
  // each mark: the reward's icon (a cup, a glass, a cookie, a star; a gift when it's ready, or for the big order) and its words
  const label = (s) => s.big ? `${GIFT}<em>${s.off ? `${esc(s.off)} · ` : ""}${s.big.percentOff}% off<br />or spin</em>`
    : s.rule ? `${cardOf(s.rule).ready ? GIFT : iconOf(s.rule)}${s.off || (cardOf(s.rule).ready ? "ready" : "star")}` : s.off;
  const title = (s) => [s.off, s.rule && (cardOf(s.rule).ready ? `${s.rule.name} ready` : `${s.rule.name} star`), s.big && `${s.big.percentOff}% off or a spin`].filter(Boolean).join(" and ");
  // only the mark the order has reached is lit, with its icon and words; the ones passed keep just their dot and amount
  const now = steps.findLastIndex((s) => t.subtotal >= s.min);
  const markClass = (i) => i < now ? "got meter__mark--past" : i === now ? "got meter__mark--now" : "";
  return `<div class="offers"><p class="offer-note">${nextOffer(t)}</p><div class="meter${steps.some((s) => s.big) ? " meter--big" : ""}" style="--was:${was};--p:${p}" role="group" aria-label="Offers and stars"><div class="meter__track"><i></i></div>${steps.map((s, i) => `<div class="meter__mark ${markClass(i)}${s.rule || s.big ? " meter__mark--star" : ""}${s.big ? " meter__mark--big" : ""}" style="--x:${x(i)}" title="${esc(title(s))} from ${rs(s.min)}"><b>${label(s)}</b><span>${rs(s.min)}</span></div>`).join("")}</div></div>`;
}
const stepper = (m) => buyButton(m, state.cart[m.id]);
/* the add-ons for a dish, once it is in the cart */
const extras = (m) => state.cart[m.id] ? addOnsFor(m).map((a) => `<div class="extra"><span>${a.label} <b>+${rs(a.price)}</b></span><div data-step="${a.id}">${stepper(a)}</div></div>`).join("") : "";
const itemRows = (items, free) => items.map((i) => `<div class="bill__row"><span>${i.qty} × ${esc(i.name)}</span><span>${rs(i.price * i.qty)}</span></div>`).join("")
  + (free ? `<div class="bill__row bill__row--free"><span>1 × ${esc(free.name.replace(/ \(FREE\)$/, ""))}</span><span>FREE</span></div>` : ""); // the reward's free item
/* the customer sees only the total: the service charge, CGST and SGST are in it, not listed (the amounts are the same;
   the admin and the printed bill still list them). The service charge is still optional: staff take it off in admin > Payments */
const INCLUSIVE_NOTE = "Total is inclusive of taxes and charges.";
const billRows = (t) => `
  <div class="bill__row"><span>Subtotal</span><span>${rs(t.subtotal)}</span></div>
  ${t.reward?.item ? `<div class="bill__row bill__row--off"><span>${esc(t.reward.rule === FIRST_ORDER ? "First order" : t.reward.name)}</span><span>${esc(t.reward.item.name)} free</span></div>` : ""}
  ${t.discount ? `<div class="bill__row bill__row--off"><span>${t.reward ? `${esc(t.reward.rule === FIRST_ORDER ? "First order" : t.reward.name)} ${t.percent}% off` : `Offer ${t.percent}% off`}</span><span>−${rs(t.discount)}</span></div>` : t.usedReward || t.needs ? "" : `<div class="bill__row"><span>Offer</span><span>${rs(0)}</span></div>`}
  <div class="bill__row bill__row--sum"><span>Total</span><span>${rs(t.total)}</span></div>
  ${CHARGES_ON ? `<p class="bill__note bill__note--inclusive">${INCLUSIVE_NOTE}</p>` : ""}`;

/* "How many people are at your table?", asked before every order. 0: not answered yet. The answer is kept for this table
   for a few hours, so a second order on the same visit doesn't ask again. */
const PEOPLE_KEPT_FOR = 3 * 60 * 60 * 1000;
const savePeople = () => { try { sessionStorage.setItem("kaapi-people", JSON.stringify({ table: state.table, people: state.people, at: Date.now() })); } catch {} };
function readPeople() {
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem("kaapi-people")); } catch {}
  const isRight = saved?.table === state.table && Date.now() - saved.at < PEOPLE_KEPT_FOR && Number.isInteger(saved.people) && saved.people >= 1 && saved.people <= MOST_PEOPLE;
  state.people = isRight ? saved.people : 0;
}
const peopleRow = () => `<div class="people" role="group" aria-label="How many people are at your table?"><span>How many people are at your table?</span>
  <div class="people__pick"><button type="button" data-act="fewerPeople" aria-label="One person fewer" ${state.people > 1 ? "" : "disabled"}>−</button><output aria-live="polite">${state.people}</output><button type="button" data-act="morePeople" aria-label="One person more" ${state.people < MOST_PEOPLE ? "" : "disabled"}>+</button></div></div>`;
function changePeople(by) {
  state.people = Math.min(Math.max(state.people + by, 1), MOST_PEOPLE);
  savePeople();
  $$(".people").forEach((row) => { // in place, so the button keeps its focus
    row.classList.remove("people--missing");
    $("output", row).textContent = state.people;
    $("[data-act=fewerPeople]", row).disabled = state.people <= 1;
    $("[data-act=morePeople]", row).disabled = state.people >= MOST_PEOPLE;
  });
}
/* true, and the question is pointed out, while it hasn't been answered */
function needsPeople() {
  if (state.people) return false;
  const row = $(".people");
  row?.classList.add("people--missing");
  row?.scrollIntoView({ block: "center", behavior: "smooth" });
  if (row) $("[data-act=morePeople]", row).focus({ preventScroll: true });
  toast("Please tell us how many people are at your table.");
  return true;
}
/* the bill for a placed order, laid out like a printed till receipt; add-ons sit under their dish.
   One bill for the whole order: the customer never sees how it is split between the bar and the kitchen.
   It shows straight away (no printing-out animation); the total includes the service charge and GST, not listed here. */
const kotOf = (o) => o.kotNumber ?? o.number; // the order's token, from 1 each day; o.number is the bill number, which never starts again
function billSlip(o) {
  const when = new Date(o.placedAt), num = (n) => Number(n).toLocaleString("en-IN");
  const date = when.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }).replace(/ /g, "-");
  const time = when.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const rows = o.items.map((i) => {
    const extra = String(i.id).includes("~");
    return `<div class="till__row${extra ? " till__row--extra" : ""}"><span>${extra ? "+ " + esc(i.name.replace(/ for .*/, "")) : esc(i.name)}</span><span>${i.qty}</span><span>${!i.price && / \(FREE\)$/.test(i.name) ? "FREE" : num(i.price * i.qty)}</span></div>`;
  }).join("");
  const off = o.reward ? `${o.reward.rule === FIRST_ORDER ? "First order" : rewardRule(o.reward.rule)?.name || "Reward"} ${o.percent}% off` : o.usedReward ? `Loyalty ${o.percent}% off` : `Offer ${o.percent}% off`;
  const count = o.items.filter((i) => !String(i.id).includes("~")).reduce((s, i) => s + i.qty, 0);
  return `<section class="slip"><div class="slip__paper"><div class="receipt till">
    ${CAFE?.gstNumber ? `<p class="till__gst">GSTIN: ${esc(CAFE.gstNumber)}</p>` : ""}
    <i class="till__rule till__rule--double"></i><p class="till__title">TABLE</p><i class="till__rule till__rule--double"></i>
    <p class="till__sub">BILL</p>
    <div class="till__pair"><span>Date: ${date}</span><span>Time: ${time}</span></div>
    <div class="till__pair"><span>Bill No: ${o.number}</span><span>Token: #${kotOf(o)}</span></div>
    <p class="till__table">Table No: T${o.table}</p>
    <i class="till__rule"></i>
    <div class="till__row till__row--head"><span>Item</span><span>Qty</span><span>Amt</span></div>
    <i class="till__rule"></i>
    ${rows}
    <div class="till__row till__row--count"><span>Items: ${count}</span><span></span><span></span></div>
    <i class="till__rule"></i>
    <div class="till__row till__row--sum"><span>Subtotal</span><span></span><span>${num(o.subtotal)}</span></div>
    ${o.dessertOff ? `<div class="till__row till__row--sum"><span>Free dessert</span><span></span><span>-${num(o.dessertOff)}</span></div>` : ""}
    ${o.drinkOff ? `<div class="till__row till__row--sum"><span>Free beverage</span><span></span><span>-${num(o.drinkOff)}</span></div>` : ""}
    ${o.discount ? `<div class="till__row till__row--sum"><span>${off}</span><span></span><span>-${num(o.discount)}</span></div>` : o.usedReward ? "" : `<div class="till__row till__row--sum"><span>Offer</span><span></span><span>0</span></div>`}
    <i class="till__rule till__rule--double"></i>
    <div class="till__row till__total"><span>TOTAL</span><span></span><span>Rs ${num(o.total)}</span></div>
    <i class="till__rule till__rule--double"></i>
    ${o.serviceCharge || o.cgst || o.sgst ? `<p class="till__note till__note--inclusive">${INCLUSIVE_NOTE}</p>` : ""}</div></div></section>`;
}
/* what this order did for the customer's rewards */
function earnedNote(o) {
  const used = o.reward && rewardRule(o.reward.rule), star = o.starRule && rewardRule(o.starRule);
  return [
    o.reward ? `<p class="won won--one">${GIFT} ${esc(o.reward.rule === FIRST_ORDER ? "First order offer" : used?.name || "Reward")}: ${esc(o.reward.item ? `${o.reward.item.name} free${o.reward.percent ? ` + ${o.reward.percent}% off` : ""}` : o.reward.label || `${o.reward.percent}% off`)}</p>` : "",
    star && o.rewardReady ? `<p class="won">That's ${star.starsNeeded} stars. ${esc(star.name)} is ready: your next order of ${rangeText(star)} gets a ${playName(star)}.</p>`
      : star ? `<p class="won won--one">${STAR} You earned a ${esc(star.name)} star with this order.</p>` : "",
  ].join("");
}
/* the order just placed (the last 20 minutes), or one with a spin still waiting: the bar on the menu leads back to its bill.
   There's no tracking: once placed, staff bring it over. */
const OPEN_FOR = 20 * 60 * 1000;
const isFresh = (o) => Boolean(o) && o.status !== "cancelled" && Date.now() - new Date(o.placedAt) < OPEN_FOR;
const trackBar = (o = state.order) => isFresh(o) ? `<button class="track" data-act="track"><span>Token #${kotOf(o)}: <b>order placed ✓</b></span><b>View bill</b></button>` : "";

/* suggestions on the cart page: one from each kind of food, with real photos */
const PAIRS = ["strawberry-cheesecake", "mediterranean-croissant", "peri-peri-paneer-panini", "cajun-broccoli-crispy", "classic-matcha", "demo-cafe-ice-latte"];
/* the café tables; the second picture, with the chairs pulled out and coffee served, shows on hover */
const tableArt = (n) => { const kind = (n - 1) % 2 ? "tan" : "green"; return `<span class="room"><img src="images/tables/table-${kind}.webp" alt="" /><img class="room__open" src="images/tables/table-${kind}-open.webp" alt="" /><b>${n}</b></span><span class="table__name">Table ${n}</span>`; };

/* A treat's name along its slice. A short one stays on one line; a long one ("Mexican Fajita Vegetable Panini") goes on two to
   four lines in smaller letters, so it never runs under the logo in the middle or off its slice. half: half the slice, in degrees */
const WHEEL_TEXT_SIZES = [10, 9.5, 9, 8.5, 8, 7.5, 7, 6.5, 6, 5.5, 5];
let wheelTextPen;
function wheelText(name, half) {
  wheelTextPen ||= document.createElement("canvas").getContext("2d");
  wheelTextPen.font = `700 100px ${getComputedStyle(document.body).fontFamily}`;
  const widthOf = (text, size) => wheelTextPen.measureText(text).width * size / 100 * 1.05; // a little spare, for the letter spacing
  const words = String(name).split(/\s+/).filter(Boolean);
  for (const size of WHEEL_TEXT_SIZES) for (let count = 1; count <= Math.min(4, words.length); count++) {
    const lines = [], left = [...words];
    for (let i = 0; i < count; i++) {
      const y = (i - (count - 1) / 2) * size * 1.1, reach = Math.abs(y) + size / 2; // how far this line is from the middle of the slice
      const room = 84 - Math.max(22, half < 90 ? reach / Math.tan(half * Math.PI / 180) + 1 : 0); // the slice narrows towards the logo
      let text = "";
      while (left.length && widthOf(`${text} ${left[0]}`.trim(), size) <= room) text = `${text} ${left.shift()}`.trim();
      lines.push({ text, y });
    }
    if (!left.length && lines.every((line) => line.text)) return { size, lines };
  }
  return { size: 5, lines: [{ text: String(name), y: 0 }] };
}

/* a reward's wheel: what it can give, one slice each with its name along it */
const at = (r, deg) => { const a = (deg - 90) * Math.PI / 180; return `${(r * Math.cos(a)).toFixed(2)} ${(r * Math.sin(a)).toFixed(2)}`; };
function wheel(prizes) {
  const SLICE = 360 / prizes.length;
  const slices = prizes.map((p, i) => {
    const mid = i * SLICE, { size, lines } = wheelText(p, SLICE / 2);
    const shape = prizes.length === 1 ? `<circle class="slice slice--0" r="90" />` // the only treat left in stock: the whole wheel
      : `<path class="slice slice--${i}" d="M0 0L${at(90, mid - SLICE / 2)}A90 90 0 0 1 ${at(90, mid + SLICE / 2)}Z" />`;
    return `${shape}
      <g transform="rotate(${mid})">${lines.map(({ text, y }) => `<text class="slice-t slice-t--${i}" style="font-size:${size}px" transform="rotate(-90)" x="84" y="${y.toFixed(2)}" text-anchor="end" dominant-baseline="central">${esc(text)}</text>`).join("")}</g>`;
  }).join("");
  const ticks = Array.from({ length: 56 }, (_, i) => `<path class="tick${i % 8 ? "" : " tick--big"}" transform="rotate(${i * 360 / 56})" d="M0 -95.5V-${i % 8 ? 93 : 91.5}" />`).join("");
  return `<div class="wheel"><svg viewBox="-102 -102 204 204" aria-hidden="true">
    <circle class="wheel__rim" r="100" /><g>${ticks}</g>
    <g id="wheelTurn">${slices}</g>
    <circle class="wheel__hub" r="19" /><image href="images/logo-sm.webp" x="-16" y="-16" width="32" height="32" />
  </svg><i class="wheel__pin"></i></div>`;
}
/* after the bill: a link straight to the café's "write a review" box on Google */
const GOOGLE_G = '<svg class="g" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M22.6 12.2c0-.8-.1-1.5-.2-2.2H12v4.2h5.9a5 5 0 0 1-2.2 3.3v2.7h3.6c2.1-1.9 3.3-4.8 3.3-8z"/><path fill="#34A853" d="M12 23c3 0 5.5-1 7.3-2.7l-3.6-2.8c-1 .7-2.2 1.1-3.7 1.1-2.9 0-5.3-1.9-6.2-4.5H2.1v2.8A11 11 0 0 0 12 23z"/><path fill="#FBBC05" d="M5.8 14.1a6.6 6.6 0 0 1 0-4.2V7.1H2.1a11 11 0 0 0 0 9.8z"/><path fill="#EA4335" d="M12 5.4c1.6 0 3.1.6 4.2 1.7l3.2-3.2A11 11 0 0 0 2.1 7.1l3.7 2.8C6.7 7.3 9.1 5.4 12 5.4z"/></svg>';
const reviewCard = () => `<section class="card review" id="review">
    <div class="review__stars" aria-hidden="true">${STAR.repeat(5)}</div>
    <h2>Enjoyed your visit?</h2><p>Tell others on Google. It takes a minute and means a lot to us.</p>
    <a class="btn btn--cream review__btn" href="${GOOGLE_REVIEW_URL}" target="_blank" rel="noopener" data-act="google">${GOOGLE_G}Write a review on Google</a></section>`;

/* ================= Screens ================= */
const views = {
  login() {
    const l = state.login;
    return `<div class="scene">
      <i class="scene__hill" aria-hidden="true"></i>
      <section class="lcard">
        <img class="lcard__logo" src="images/logo-sm.webp" alt="" />
        ${l ? `<h1>Enter your code</h1>
          ${l.demoCode ? `<p class="demo"><b>Demo mode:</b> WhatsApp isn't connected yet, so nothing was sent to +91 ${esc(l.phone)}. Your code is <b>${l.demoCode}</b></p>` : `<p class="lcard__lede">Sent on WhatsApp to <b>+91 ${esc(l.phone)}</b></p>`}
          <form id="otpForm" novalidate>
            <label class="sr-only" for="code">6-digit code</label>
            <div class="pill"><input class="code" id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="••••••" aria-describedby="err" /></div>
            <p class="err" id="err" role="alert"></p>
            <button class="lcard__btn" type="submit">Log in</button>
          </form>
          <div class="login__links"><button data-act="resend" id="resend">Send a new code</button><button data-act="renumber">Change number</button></div>`
        : `<h1>${state.table ? `Table ${state.table}` : "Log in"}</h1>
          <p class="lcard__lede">${!canOrderHere() ? "Log in to see your orders and rewards." : totals().count ? "Your cart is saved. Log in to order." : "Order from your table with WhatsApp."}</p>
          <form id="phoneForm" novalidate>
            <label class="sr-only" for="name">Your name</label>
            <div class="pill"><input id="name" autocomplete="given-name" maxlength="40" placeholder="Your name" value="${esc(state.draft?.name || "")}" /></div>
            <label class="sr-only" for="phone">WhatsApp number</label>
            <div class="pill pill--phone"><span>+91</span><input id="phone" type="tel" inputmode="numeric" autocomplete="tel-national" maxlength="15" placeholder="WhatsApp number" value="${esc(state.draft?.phone || "")}" aria-describedby="err" /></div>
            <div class="terms">
              <label class="terms__ok"><input id="agree" type="checkbox"${state.draft?.agree ? " checked" : ""} /><span>I accept the <a href="terms.html">Terms &amp; Conditions</a> and <a href="privacy.html">Privacy Policy</a></span></label>
              <p class="terms__note">We use your name and WhatsApp number only for login codes, your orders, rewards and order alerts.</p>
            </div>
            <p class="err" id="err" role="alert"></p>
            <button class="lcard__btn" type="submit">Continue</button>
          </form>
          <p class="lcard__note">We'll send a one-time code on WhatsApp.</p>`}
      </section>
    </div>`;
  },

  tables() {
    return `${trackBar()}${starCard()}
      <div class="head"><div><h1>Hi ${esc(state.user.name.split(" ")[0])}, where are you sitting?</h1><p>Select your table to see the menu.</p></div></div>
      <div class="tables">${TABLE_NUMBERS.map((n, i) => state.inUse.includes(n)
        ? `<button class="table table--in-use" style="--i:${i}" data-table="${n}" aria-label="Table ${n} is in use">${tableArt(n)}<span class="table-in-use-label">In use</span></button>`
        : `<button class="table" style="--i:${i}" data-table="${n}" aria-label="Select table ${n}">${tableArt(n)}</button>`).join("")}</div>`;
  },

  menu() {
    const parts = menuParts(), today = parts[0][0] === TODAYS_SPECIAL;
    // website ordering off and no table QR scanned in this tab: the menu to look at, with no Add buttons
    const ordering = canOrderHere();
    return `${trackBar()}
      <section class="mhead"><div class="mhead__top"><div><h1>${ordering ? `Table ${state.table}` : "Our menu"}</h1><p>Everything is eggless, and our breads are baked in house.</p>${ordering ? "" : isAway() ? `<div class="menu-away-note" role="status"><h2>${AWAY.title}</h2><p>${AWAY.text}</p><button class="btn btn--sm btn--cream" data-act="here">I'm at the cafe now</button></div>` : '<p class="menu-scan-qr-note">To order, please scan the QR code on your table.</p>'}</div>${ordering && WEB_ORDERING ? `<button class="mhead__change" data-act="tables"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h13l-3.5-3.5M20 16H7l3.5 3.5" /></svg>Change table</button>` : ""}</div><div class="mhead__grid" aria-label="Loyalty points and offers">${loyaltyCards()}${offersPanel()}</div></section>
      <div class="menu">
        <button class="catbtn" id="catbtn" data-act="cats" aria-expanded="false" aria-controls="catnav"><span>Categories</span><b id="catNow"></b><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9.5 6 6 6-6" /></svg></button>
        <div class="catbox" id="catbox"><nav class="catnav${today ? " catnav--today" : ""}" id="catnav" aria-label="Menu categories">${parts.map(([id, l, photo]) => `<a href="#cat-${id}" data-jump="cat-${id}"><img src="${sectionPhoto(photo)}" alt="" onerror="this.onerror=null;this.src='${SECTION_PHOTO_MISSING}'" /><span>${l}</span></a>`).join("")}</nav></div>
        <div class="menu__list">
          <label class="find"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></svg><input id="find" type="search" placeholder="Search the menu" aria-label="Search the menu" autocomplete="off" /></label>
          <p class="find__none" id="findNone" role="status"></p>
          ${parts.map(([id, l, , items]) => `<section class="cat${id === TODAYS_SPECIAL ? " cat--today" : ""}" id="cat-${id}"><div class="cat__head"><h2>${l}</h2><span>${items.length} ${items.length === 1 ? "item" : "items"}</span></div>${id === TODAYS_SPECIAL ? `<p class="cat__when">${SPECIALS_DAYS}, ${SPECIALS_HOURS}</p>` : ""}<div class="items">${items.map((m) => `
            <article class="item" data-item="${m.id}"><div class="item__img"><img src="${photoSrc(m.img)}" alt="" loading="lazy" decoding="async" /></div><div class="item__txt"><h3>${m.name}</h3>${m.desc ? `<p>${m.desc}</p>` : ""}${stockNote(m) ? `<span class="item-stock-note">${stockNote(m)}</span>` : ""}</div><span class="item__price">${priceTag(m)}</span>${ordering ? `<div data-step="${m.id}">${stepper(m)}</div><div class="extras" data-extras="${m.id}">${extras(m)}</div>` : ""}</article>`).join("")}</div></section>`).join("")}
        </div>
        <aside class="bill"><div class="receipt" id="bill"></div></aside>
      </div>
      <div class="bar" id="bar"></div>`;
  },

  cart() {
    const t = totals();
    if (!t.count) return `<div class="empty void">
      <section class="void__hero">
        <div class="void__txt"><h1>Your tray is empty</h1><p>Fresh coffee and bakes are a tap away.</p>
          <button class="btn btn--dark" data-act="browse">Browse the menu</button></div>
        <div class="void__art"><img src="images/latte-top.jpg" alt="" /><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M0 0 H55 C 20 25, 30 60, 8 78 S 0 95, 0 100 Z"/></svg></div>
      </section></div>`;
    const tray = t.items.filter((i) => !i.dish), more = PAIRS.map(findItem).filter((m) => m && !state.cart[m.id] && !isOutOfStock(m)).slice(0, 4);
    return `<div class="cart">
      <div class="cart__main">
        <header class="cart__head"><div><h1>Your tray</h1><p>${t.count} ${t.count === 1 ? "item" : "items"}, made fresh when you order</p></div>
          ${state.user && state.table && WEB_ORDERING ? `<button class="cart__table" data-act="cartTable" aria-label="Change table, now table ${state.table}"><span>Table</span><b>${state.table}</b><small>Change</small></button>` : ""}</header>
        <div class="tray">${tray.map((i, n) => `<article class="dish" style="--n:${n}">
          <img src="${photoSrc(i.img)}" alt="" />
          <div class="dish__txt"><h3>${esc(i.name)}</h3><span>${rs(i.price)} each</span></div>
          <div class="dish__buy"><div data-step="${i.id}">${stepper(i)}</div><b>${rs(i.price * i.qty)}</b></div>
          <div class="extras">${extras(i)}</div></article>`).join("")}
          ${t.freeLine ? `<article class="dish dish--free" style="--n:${tray.length}"><img src="${photoSrc(t.freeLine.img)}" alt="" /><div class="dish__txt"><h3>${esc(t.reward.item.name)}</h3><span>${esc(t.reward.rule === FIRST_ORDER ? "First order" : t.reward.name)}</span></div><div class="dish__buy"><b class="dish__free">FREE</b></div></article>` : ""}</div>
        ${more.length ? `<section class="cart__more"><h2>Goes well with your order</h2><div class="picks">${more.map((m) => `<article class="pick"><img src="${photoSrc(m.img)}" alt="" loading="lazy" decoding="async" /><div><h3>${esc(m.name)}</h3><b>${priceTag(m)}</b></div><button class="pick__add" data-id="${m.id}" data-qty="1" aria-label="Add ${esc(m.name)}"></button></article>`).join("")}</div></section>` : ""}
      </div>
      <aside class="chit"><div class="chit__paper">
        <div class="chit__top"><img src="images/logo-sm.webp" alt="" /><div><b>Order ticket</b><small>${state.table ? `Table ${state.table}` : "Demo Cafe"}</small></div></div>
        <div class="chit__items">${itemRows(t.items, t.freeLine)}</div>
        <div class="chit__sum">${billRows(t)}</div>
        ${spendMeter(t)}
        ${rewardBox(t)}
        ${earnLine(t) ? `<p class="earn">${STAR}${earnLine(t)}</p>` : ""}
        ${state.user && state.table ? peopleRow() : ""}
        <button class="btn btn--orange chit__go" data-act="checkout">${!state.user ? "Log in to order" : state.table ? `Place order · ${rs(t.total)}` : "Choose your table"}</button>
        <button class="chit__back" data-act="browse">Add more from the menu</button>
      </div></aside>
    </div>`;
  },

  /* your details and buttons on the left; loyalty points and recent orders on the right */
  profile() {
    const u = state.user, orders = state.orders, SHOWN = 3;
    const dayKey = (ms) => new Date(ms).toDateString();
    const day = (ms) => dayKey(ms) === dayKey(Date.now()) ? "Today" : dayKey(ms) === dayKey(Date.now() - 864e5) ? "Yesterday" : new Date(ms).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
    const clock = (ms) => new Date(ms).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });
    // orders under their day, newest first
    const pastDays = (list) => [...new Set(list.map((o) => dayKey(o.placedAt)))].map((k) => {
      const of = list.filter((o) => dayKey(o.placedAt) === k);
      return `<h3 class="past-day">${day(of[0].placedAt)}</h3><ul class="past-list">${of.map(orderRow).join("")}</ul>`;
    }).join("");
    // a tap opens the order's full bill underneath: every item, its add-ons, the charges and the total
    const orderRow = (o) => {
      const dishes = o.items.filter((i) => !String(i.id).includes("~")), photo = dishes.map((i) => MENU.find((m) => m.id === i.id)?.img).find(Boolean);
      const open = state.openBill === o.id;
      return `<li class="past-item"><button type="button" class="past${o.status === "cancelled" ? " past--off" : ""}" data-act="pastBill" data-id="${esc(o.id)}" aria-expanded="${open}" aria-label="Bill ${o.number}, ${rs(o.total)}. ${open ? "Hide" : "Show"} the items">
        <span class="past__img">${photo ? `<img src="${photoSrc(photo)}" alt="" loading="lazy" decoding="async" />` : CUP}</span>
        <span class="past__txt"><b>${(dishes.length ? dishes : o.items).map((i) => `${i.qty} × ${esc(i.name)}`).join(", ")}</b><small>${clock(o.placedAt)} · Table ${o.table} · Bill ${o.number}</small></span>
        <span class="past__sum"><b>${rs(o.total)}</b>${o.status === "cancelled" ? `<small class="past__tag past__tag--off">Cancelled</small>` : isFresh(o) ? `<small class="past__tag">Order placed</small>` : ""}</span>
        <svg class="past__open" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9.5 6 6 6-6" /></svg></button>
        ${open ? `<div class="past__bill">${billSlip(o)}</div>` : ""}</li>`;
    };
    // one card for each reward: its stars, this month's dates and orders, and the months that ended
    const points = (r) => {
      const c = cardOf(r), n = r.starsNeeded, have = c.ready ? n : c.stars, mine = state.history.filter((h) => h.starRule === r.id || h.rewardRule === r.id);
      const thisMonth = c.startedAt ? mine.filter((h) => h.starRule === r.id && h.windowStart === c.startedAt) : [];
      const ended = [...new Set(mine.filter((h) => h.starRule === r.id && h.windowStart && h.windowStart !== c.startedAt).map((h) => h.windowStart))].map((start) => {
        const stars = mine.filter((h) => h.starRule === r.id && h.windowStart === start).length, used = mine.find((h) => h.rewardRule === r.id && h.rewardStart === start);
        return `<li><span>${dmy(start)} to ${dmy(lastDay(rewardEnds(start, r.validMonths)))}</span><b>${used ? `Used ${dayMonth(used.placedAt)}${used.rewardLabel ? `: ${esc(used.rewardLabel)}` : ""}` : `${stars} of ${n} stars, ended`}</b></li>`;
      });
      return `<article class="pts${c.ready ? " pts--ready" : ""}">
        <div class="pts__top"><span class="pts__icon">${iconOf(r)}</span><div><h3>${esc(r.name)}</h3><p>Orders of ${rangeText(r)}</p></div><span class="pts__count">${c.ready ? "Ready" : `${c.stars} of ${n}`}</span></div>
        <div class="pts__bar" style="grid-template-columns:repeat(${n},1fr)" role="img" aria-label="${c.ready ? "Reward ready" : `${c.stars} of ${n} stars`}">${Array.from({ length: n }, (_, i) => `<i class="${i < have ? "on" : ""}" style="--i:${i}"></i>`).join("")}</div>
        <p class="pts__say">${c.startedAt ? `Started <b>${dmy(c.startedAt)}</b> · valid till <b>${dmy(lastDay(c.endsAt))}</b>` : `Your next order of ${rangeText(r)} starts your month.`}</p>
        ${c.ready ? `<p class="pts__say"><b>${c.prize ? `You won ${esc(prizeName(c.prize))}` : `A ${playName(r)} is waiting`}</b> for your next order of ${rangeText(r)}${!c.prize && r.spinMin != null ? ` (${r.percentOff}% off below ${rs(r.spinMin)})` : ""}. Use it by <b>${dmy(lastDay(c.endsAt))}</b>.</p>` : ""}
        ${thisMonth.length ? `<ul class="pts__list" aria-label="${esc(r.name)} orders this month">${thisMonth.map((h) => `<li><span>${dayMonth(h.placedAt)} · Bill ${h.number} · ${rs(h.subtotal)}</span><b>${STAR}+1</b></li>`).join("")}</ul>` : ""}
        ${ended.length ? `<details class="pts__old"><summary>Ended months</summary><ul>${ended.join("")}</ul></details>` : ""}
      </article>`;
    };
    const first = firstOffer();
    return `<div class="me">
      <header class="me__card">
        <span class="me__avatar" aria-hidden="true">${esc([...u.name][0].toUpperCase())}</span>
        <div class="me__who"><h1>${esc(u.name)}</h1><p>+91 ${esc(u.phone.replace(/(\d{5})(\d{5})/, "$1 $2"))}</p></div>
        <div class="me__btns"><button class="me__order" data-act="browse">${canOrderHere() ? "Order now" : "View menu"}</button>
          <button class="me__out" data-act="logout"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 16l-4-4 4-4M6 12h10"/></svg>Log out</button></div>
      </header>
      <div class="me__main">
        <section class="me__box me__box--pts" aria-labelledby="ptsTitle"><div class="me__head me__head--stars"><div><h2 id="ptsTitle">Loyalty points</h2><p>Each reward's month starts with its first star</p></div></div>
          <div class="pts-grid">${starRewards().map(points).join("")}
            ${first && u.loyalty?.firstOrder ? `<article class="pts pts--first"><div class="pts__top"><span class="pts__icon">${GIFT}</span><div><h3>First order of ${rs(first.min)} or more</h3><p>${first.percentOff}% off, or a spin: ${esc(prizesText(first))}</p></div></div></article>` : ""}</div></section>
        <section class="me__box" aria-labelledby="pastTitle"><div class="me__head"><h2 id="pastTitle">Recent orders</h2></div>
          ${orders.length ? `${pastDays(state.allPast ? orders : orders.slice(0, SHOWN))}${orders.length > SHOWN ? `<button class="past-more" data-act="past" aria-expanded="${!!state.allPast}">${state.allPast ? "Show fewer" : `Show ${orders.length - SHOWN} more`}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9.5 6 6 6-6" /></svg></button>` : ""}`
            : '<p class="me__empty">No orders yet. Your first one will show up here.</p>'}</section>
      </div>
      <div class="me__end">${state.sure ? `<section class="bye" role="alertdialog" aria-labelledby="byeTitle" aria-describedby="byeText">
        <h2 id="byeTitle">Delete your account?</h2>
        <p id="byeText">Your stars and rewards will be gone for good, and you'll be logged out. Past orders stay in the café's records with the name you gave, but not your number. You can delete it once all your orders are paid.</p>
        <div class="bye__btns"><button class="btn btn--cream btn--sm" data-act="keep">Keep my account</button><button class="btn btn--sm bye__yes" data-act="erase">Delete account</button></div>
      </section>` : `<button class="me__delete" data-act="sure"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/></svg>Delete account</button>`}</div></div>`;
  },

  status() {
    const o = state.order;
    // the café cancelled it (an emergency): nothing to pay, and any reward used on it is back
    if (o.status === "cancelled") return `<div class="narrow"><div><h1>This order was cancelled</h1>
      <p class="lede">The café cancelled order #${o.number}, so you won't be charged for it. Any reward you used on it is back in your account. Please ask our staff if you have a question.</p></div>
      ${canOrderHere() ? '<div class="actions"><button class="btn btn--green" data-act="again">Order something else</button></div>' : ""}</div>`;
    // placed is the last step the customer sees: their token (the order number) and the bill; staff bring it over
    return `<div class="narrow"><div class="placed">
        <span class="placed__tick" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></span>
        <h1>Order placed</h1>
        <p class="placed__token">Your token <b>#${kotOf(o)}</b></p>
        <div class="placed__thanks">
          <p class="placed__thanks-big">🎉 Thank you for your order!</p>
          <p class="placed__thanks-small">❤️ Do visit us again soon — until then, we’ll miss you! 💕</p>
        </div></div>
      ${earnedNote(o)}
      ${billSlip(o)}
      ${reviewCard()}
      ${canOrderHere() ? '<div class="actions"><button class="btn btn--green" data-act="again">Order something else</button></div>' : ""}</div>`;
  },
};

function render() {
  app.innerHTML = (["login", "cart", "profile"].includes(state.view) || !canOrderHere() ? "" : steps()) + views[state.view]();
  paintCart(state.cart); paintProfile(state.user);
  if (state.view === "login") $("#code")?.focus();
  if (state.view === "login" && state.login) countdown();
  spy?.disconnect(); boxSpy?.disconnect();
  if (state.view === "menu") { renderBill(); watchCategories(); }
}
/* marks the category being looked at */
let spy, boxSpy;
function watchCategories() {
  const nav = $("#catnav"), phone = matchMedia("(max-width: 600px)").matches;
  // how much of the screen top is taken by the header and the category list
  const taken = phone ? 124 : 68 + nav.offsetHeight;
  app.style.setProperty("--taken", taken + "px");
  spy = new IntersectionObserver((seen) => {
    const first = $(".cat:not([hidden])"); // above the first category, the first one counts
    const now = seen.filter((e) => e.isIntersecting).pop() || (first?.getBoundingClientRect().top > taken + 60 && { target: first });
    if (!now) return;
    $$("a", nav).forEach((a) => {
      const on = a.dataset.jump === now.target.id;
      a.classList.toggle("active", on);
      if (on) { a.setAttribute("aria-current", "true"); $("#catNow").textContent = a.textContent; } else a.removeAttribute("aria-current");
    });
  }, { rootMargin: `-${taken + 60}px 0px -${Math.max(0, innerHeight - taken - 130)}px 0px` });
  $$(".cat").forEach((c) => spy.observe(c));
  boxSpy = new IntersectionObserver(([e]) => { if (!$("#catnav").classList.contains("open")) $("#catbtn").classList.toggle("show", !e.isIntersecting); }, { rootMargin: "-60px 0px 100000px 0px" }); // only "above the screen" counts as out, so a fast jump past the list is noticed too
  boxSpy.observe($("#catbox"));
}
function showCats(open) {
  const box = $("#catbox");
  box.style.minHeight = open ? box.offsetHeight + "px" : ""; // the page must not jump while the list is out of its place
  $("#catnav").classList.toggle("open", open);
  $("#catbtn").setAttribute("aria-expanded", open);
}
addEventListener("resize", () => { if (state.view === "menu") { spy.disconnect(); boxSpy.disconnect(); watchCategories(); } });
function findItems(text) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  let found = 0;
  $$(".cat").forEach((cat) => {
    const label = $("h2", cat).textContent;
    let any = 0;
    $$(".item", cat).forEach((item) => {
      const hit = words.every((word) => (label + " " + $("h3", item).textContent).toLowerCase().includes(word));
      item.hidden = !hit;
      any += hit;
    });
    cat.hidden = !any;
    found += any;
  });
  $("#findNone").textContent = found ? "" : `We don't have "${text.trim()}". Try another word.`;
}
document.addEventListener("input", (e) => { if (e.target.id === "find") findItems(e.target.value); });
function go(view, push = true) {
  // website ordering off: no choosing a table (the QR sets it), and without a QR in this tab, no cart either
  const viewOnly = !canOrderHere(), firstView = viewOnly || !WEB_ORDERING ? "menu" : "tables";
  if (view === "tables" && (!WEB_ORDERING || viewOnly)) view = "menu";
  if (view === "cart" && viewOnly) view = "menu";
  if (!["login", "cart"].includes(view) && !state.user && !(viewOnly && view === "menu")) { state.next = ["profile", "tables", "status"].includes(view) ? view : ""; view = "login"; }
  if (view === "login" && state.user) view = firstView;
  if (view === "menu" && !state.table && !viewOnly) view = "tables";
  if (!views[view]) view = firstView;
  if (view === "status" && !state.order) view = firstView;
  if (!["tables", "login"].includes(view)) state.fromCart = false;
  state.view = view; state.spinning = false; state.sure = false; state.allPast = false; state.openBill = "";
  if (state.table) { remember(state.table); readPeople(); }
  clearInterval(poll); clearInterval(tick);
  if (push) history.pushState({ view }, "", location.pathname + (state.table && view !== "tables" ? `?table=${state.table}` : "") + (HASH[view] ? "#" + HASH[view] : ""));
  render();
  smooth.resize(); // the page just changed height: without this a link to a dish or category, opened from the home page, stays at the top
  smooth.scrollTo(0, { immediate: true, force: true }); // a new page starts at the top, with no glide left over
  if (view !== "login") app.focus({ preventScroll: true });
  if (view === "menu" && state.dish) showDish();
  if (view === "menu" && state.cat) { const cat = document.getElementById("cat-" + state.cat); if (cat) smooth.scrollTo(cat, { immediate: true, force: true }); state.cat = ""; }
  if (view === "status" || isFresh(state.order)) poll = setInterval(refresh, 15_000); // keeps watching a fresh order, in case the café has to cancel it
}

/* the menu opened at one dish (orders.html?dish=…, the Today's special pop-up) */
function showDish() {
  const id = state.dish, item = $$(".item").find((el) => el.dataset.item === id);
  state.dish = ""; state.cat = "";
  if (item) { smooth.scrollTo(item, { immediate: true, force: true }); item.classList.add("item--picked"); }
  else if (SPECIALS.items.includes(id)) toast(specialsOn() ? "Sorry, that dish is sold out." : `${SPECIALS_DAYS}, ${SPECIALS_HOURS}.`);
}
/* the Today's special pop-up: a dish or "Order now" opens the menu there (after the table, if one is still to be chosen) */
const showSpecial = (everyTime) => openTodaysSpecial({ everyTime, onPick: ({ dish, cat }) => { state.dish = dish; state.cat = cat; go("menu"); } });

/* ================= Basket ================= */
/* the star this order earns */
function earnLine(t) {
  const rule = t.starRule && rewardRule(t.starRule);
  if (rule) return `You'll earn a ${esc(rule.name)} star (${Math.min(cardOf(rule).stars + 1, rule.starsNeeded)} of ${rule.starsNeeded})`;
  const used = rewardRule(t.reward?.rule || t.needsRule);
  if (used) return `This order uses your ${esc(used.name)}, so it earns no star`;
  const kept = rewardRule(t.skipped);
  if (kept) return `Your ${esc(kept.name)} is waiting, so this order earns no star`;
  const lowest = starRewards()[0];
  return lowest && t.subtotal < lowest.min ? `${rs(lowest.min - t.subtotal)} more for a ${esc(lowest.name)} star` : "";
}
/* the reward in the cart: what to do before ordering (choose, toss or spin, pick), what this order gets, and what's waiting */
function rewardBox(t) {
  if (!state.user?.loyalty) return "";
  const others = readyElsewhere(t);
  const first = firstOffer(), box = (cls, title, note, end = "") => `<div class="rwd${cls}"><span class="rwd__icon">${GIFT}</span><div class="rwd__txt"><b>${title}</b><small>${note}</small></div>${end}</div>`;
  const choices = (list) => `<div class="rwd__choices">${list}</div>`;
  const big = bigOffer(), bigNote = bigLostNote(t);
  if (t.needs === "big") return box("", `Order of ${rs(big.min)} or more`, "Choose one. This order earns a star too.",
    choices(`<button class="rwd__choice" data-act="rewardBig" data-big="percent">${big.percentOff}% off the bill</button><button class="rwd__choice" data-act="rewardBig" data-big="spin">A spin for a free treat</button>`)) + others;
  if (t.needs === "first") return box("", `First order of ${rs(first.min)} or more`, "Choose one. This order earns a star too.",
    choices(`<button class="rwd__choice" data-act="rewardFirst" data-first="percent">${first.percentOff}% off the bill</button><button class="rwd__choice" data-act="rewardFirst" data-first="spin">A spin for a free treat</button>`));
  if (t.needs === "spin") {
    const r = rewardRule(t.needsRule), toss = playName(r) === "coin toss";
    const first = isChoiceOffer(r.id); // the first and the big order: no "Not now", it's this order's offer
    return box(" rwd--go", esc(spinTitle(r)), `${r.spinPercentOff ? `You get ${r.spinPercentOff}% off this bill. ` : ""}${toss ? "Toss the coin" : "Spin the wheel"} to win a free treat for this order.${first ? "" : " Or keep it for a later order."}`,
      `<div class="rwd__btns"><button class="btn btn--orange btn--sm rwd__go" data-act="rewardPlay" data-rule="${r.id}">${toss ? "Toss now" : "Spin now"}</button>${first ? "" : `<button class="rwd__change" data-act="rewardSkip" data-rule="${r.id}">Not now</button>`}</div>`) + others;
  }
  if (t.needs === "pick") return box("", `You won ${esc(t.prize.label)}`, "Pick the one you'd like. It's added free.",
    choices(prizeChoices(t.prize).map((m) => `<button class="rwd__choice" data-act="rewardPick" data-id="${m.id}">${esc(m.name)}</button>`).join(""))) + others;
  if (t.reward) {
    const r = rewardRule(t.reward.rule), won = t.reward.prize.id != null, more = !won && r?.spinMin != null && t.subtotal < r.spinMin;
    const change = t.reward.prize.kind === "pick" ? `<button class="rwd__change" data-act="rewardRepick">Change</button>`
      : t.reward.rule === FIRST_ORDER && !won ? `<button class="rwd__change" data-act="rewardFirst" data-first="">Change</button>`
      : t.reward.rule === BIG_ORDER && !won ? `<button class="rwd__change" data-act="rewardBig" data-big="">Change</button>`
      : more ? `<button class="rwd__change" data-act="rewardSkip" data-rule="${r.id}">Not now</button>` : "";
    const lost = t.lostPrize ? `<p class="rwd-note rwd-note--oops">${GIFT}<span>Oops! Your order is now below ${rs(r.spinMin)}, so your ${esc(withBonus(r, `${prizeName(t.lostPrize)} free`))} has been removed. Only ${t.percent}% off applies.</span></p>` : "";
    return box(" rwd--done", `${esc(t.reward.rule === FIRST_ORDER ? "First order" : t.reward.name)}: ${esc(t.reward.item ? `${t.reward.item.name} free${t.percent ? ` + ${t.percent}% off` : ""}` : `${t.percent}% off`)}`,
      more ? `Add ${rs(r.spinMin - t.subtotal)} more for ${r.spinPercentOff ? `${r.spinPercentOff}% off + ` : ""}${t.lostPrize ? `your ${esc(prizeName(t.lostPrize))} back` : "a spin"} instead, or keep it for later.` : `${t.reward.item ? "Added to this order" : "Taken off this bill"}${won && !isChoiceOffer(t.reward.rule) ? ", as you won it" : ""}. Bill offers don't apply with a reward.`, change) + lost + others;
  }
  const kept = rewardRule(t.skipped);
  if (kept) return box(" rwd--kept", `${esc(kept.name)} kept for later`, `It waits for your next order of ${rangeText(kept)}, till ${dmy(lastDay(cardOf(kept).endsAt))}. Normal bill offers apply to this order.`,
    `<button class="rwd__change" data-act="rewardUnskip">Use it now</button>`) + bigNote + others;
  if (first && state.user.loyalty.firstOrder && t.subtotal < first.min) return bigNote + others + `<p class="rwd-note">${GIFT}<span>First order: add ${rs(first.min - t.subtotal)} more for ${first.percentOff}% off or a spin.</span></p>`;
  return bigNote + others;
}
/* the title over a spin: the first or big order's own, or "Reward 999 is ready" */
const spinTitle = (r) => r.id === FIRST_ORDER ? "Your first order spin" : r.id === BIG_ORDER ? "Your big order spin" : `${r.name} is ready`;
/* a big order spin won already, while the cart is below the big order amount (or outside offer hours): the prize waits */
function bigLostNote(t) {
  const big = bigOffer();
  if (!t.bigLost || !big) return "";
  const say = t.subtotal < big.min ? `Oops! Your order is now below ${rs(big.min)}, so your ${esc(prizeName(t.bigLost))} has been removed. Add ${rs(big.min - t.subtotal)} more to get it back.`
    : `Your ${esc(prizeName(t.bigLost))} from the big order spin is only during offer hours (${WEEKEND_HOURS} on Saturday and Sunday).`;
  return `<p class="rwd-note rwd-note--oops">${GIFT}<span>${say}</span></p>`;
}
/* the rewards that are ready but not for an order this size: "Oops" above their range, "add more" below it */
function readyElsewhere(t) {
  const here = rewardFor(t.subtotal)?.id, earns = rewardRule(t.starRule);
  return starRewards().filter((r) => r.id !== here && cardOf(r).ready).map((r) => {
    const c = cardOf(r), what = r.spinMin != null && t.subtotal < r.spinMin ? "reward" : playName(r), below = t.subtotal < r.min, instead = earns ? ` This order earns a ${esc(earns.name)} star instead.` : "";
    // a prize won already: removed from a cart outside its range, and back (the same one, no new spin) once the cart is in it again
    const say = c.prize ? (below ? `Oops! Your order is now below ${rs(r.min)}, so your ${esc(r.name)} prize (${esc(prizeName(c.prize))}) has been removed. It's only for orders of ${rangeText(r)}.`
        : `Oops! Your ${esc(r.name)} prize (${esc(prizeName(c.prize))}) is only for orders of ${rangeText(r)}, so it isn't on this order.${instead}`)
      : below ? `Add ${rs(r.min - t.subtotal)} more to use your ${esc(r.name)} ${esc(what)}.`
      : `Oops! Your ${esc(r.name)} ${esc(what)} is only for orders of ${rangeText(r)}.${instead}`;
    return `<p class="rwd-note${below && !c.prize ? "" : " rwd-note--oops"}">${GIFT}<span>${say}</span></p>`;
  }).join("");
}
/* true, and the reward is pointed out, while it still needs the customer before the order can go */
function needsReward() {
  const t = totals();
  if (!t.needs) return false;
  const box = $(".rwd");
  box?.classList.remove("rwd--missing"); void box?.offsetWidth; box?.classList.add("rwd--missing");
  box?.scrollIntoView({ block: "center", behavior: "smooth" });
  const r = rewardRule(t.needsRule);
  toast(t.needs === "first" ? "Choose your first order offer first." : t.needs === "big" ? "Choose your big order offer first." : t.needs === "pick" ? "Pick your free item first." : `${spinTitle(r)}. ${playName(r) === "coin toss" ? "Toss the coin" : "Spin"} first, it's free.`);
  return true;
}
/* the cart's reward bits after a choice or a spin, without moving the page */
function showRewards() {
  if (state.view === "cart") render();
  else if (state.view === "menu") { renderBill(); const card = $(".lp--loyal"); if (card) card.outerHTML = loyaltyCards(); }
}
function renderBill() {
  if (!canOrderHere()) { $("#bill").innerHTML = `<h2>Ordering</h2><p>${isAway() ? "Table ordering is only available while you're inside the cafe." : "To order, please scan the QR code on your table."}</p>`; return; }
  const t = totals(), meter = spendMeter(t); // once for both: the bill and the phone's bottom bar
  $("#bill").innerHTML = `<h2>Your order</h2>${t.count
    ? `${itemRows(t.items, t.freeLine)}<hr />${billRows(t)}
       ${meter}
       ${rewardBox(t)}
       ${earnLine(t) ? `<p class="earn">${STAR}${earnLine(t)}</p>` : ""}
       <div class="bill__go">${peopleRow()}<button class="btn btn--orange" data-act="place">Place order</button></div>`
    : `<p>Nothing here yet. Add something you like.</p>${meter}`}`;
  const bar = $("#bar");
  bar.classList.toggle("show", t.count > 0);
  const waiting = t.needs ? `<div class="offers"><p class="offer-note rwd-bar">${GIFT}${t.needs === "spin" ? `${esc(spinTitle(rewardRule(t.needsRule)))}. Open your order to ${playName(rewardRule(t.needsRule)) === "coin toss" ? "toss" : "spin"}.` : t.needs === "pick" ? "Open your order to pick your free item." : t.needs === "big" ? "Big order: open your order to choose your offer." : "First order: open your order to choose your offer."}</p></div>` : "";
  bar.innerHTML = t.count ? `${waiting || meter}<div class="bar__go"><span><b>${rs(t.total)}</b><small>${t.count} ${t.count === 1 ? "item" : "items"}${CHARGES_ON ? ", with taxes" : ""}</small></span><button class="btn btn--orange" data-act="cart">View order</button></div>` : "";
}
function changeQty(id, by) {
  const item = findItem(id);
  if (!item) { dropEndedSpecials(); render(); return; } // today's special ended while the page was open
  const forDishes = item.dish ? state.cart[item.dish] || 0 : 20, most = Math.min(forDishes, mostYouCanOrder(item));
  const q = Math.min(Math.max((state.cart[id] || 0) + by, 0), most);
  if (by > 0 && (state.cart[id] || 0) >= most) {
    if (most < forDishes) toast(most ? `Only ${most} ${item.name} left.` : `${item.name} is out of stock.`); // stock (menu-data.js)
    else if (item.dish) toast(`That's one for each ${findItem(item.dish).name}. Add another to have more.`);
  }
  if (q) state.cart[id] = q; else delete state.cart[id];
  addOnsFor(item).forEach((a) => { if (state.cart[a.id] > q) { if (q) state.cart[a.id] = q; else delete state.cart[a.id]; } });
  saveCart(state.cart); orderKey = "";
  if (state.view === "cart") {
    render();
    ($(`[data-step="${id}"] [data-qty="${by}"]`) || app).focus({ preventScroll: true });
    return;
  }
  paintCart(state.cart);
  const box = $(`[data-step="${id}"]`);
  box.innerHTML = stepper(item);
  if (!item.dish) $(`[data-extras="${id}"]`).innerHTML = extras(item);
  (box.querySelector(`[data-qty="${by}"]`) || box.querySelector("button")).focus({ preventScroll: true });
  renderBill();
}

/* ================= Log in ================= */
function showError(msg) { const e = $("#err"); if (e) e.textContent = msg; else if (msg) toast(msg); }
async function busy(btn, job) {
  if (btn.disabled) return;
  btn.disabled = true;
  showError("");
  try { await job(); } catch (e) { showError(e.message); } finally { btn.disabled = false; }
}
/* reading the terms or the privacy policy from the login page: what was typed is still there on the way back */
const readForm = () => ({ name: $("#name").value.trim(), phone: $("#phone").value.trim(), agree: $("#agree").checked });
document.addEventListener("click", (e) => {
  if (!e.target.closest(".terms a")) return;
  state.draft = readForm();
  try { sessionStorage.setItem("kaapi-draft", JSON.stringify(state.draft)); } catch {}
});
function savedForm() {
  try { const draft = JSON.parse(sessionStorage.getItem("kaapi-draft")); sessionStorage.removeItem("kaapi-draft"); return draft; } catch { return null; }
}
async function askCode(draft) {
  const r = await call("otp", draft);
  state.login = { phone: draft.phone.replace(/\D/g, "").slice(-10), demoCode: r.demoCode, at: Date.now() };
  render();
}
function countdown() {
  clearInterval(tick);
  const step = () => {
    const b = $("#resend"), left = 30 - Math.floor((Date.now() - state.login?.at) / 1000);
    if (!b || !(left > 0)) { if (b) { b.disabled = false; b.textContent = "Send a new code"; } clearInterval(tick); return; }
    b.disabled = true; b.textContent = `Send a new code in ${left}s`;
  };
  step(); tick = setInterval(step, 1000);
}
document.addEventListener("submit", (e) => {
  e.preventDefault();
  const btn = e.target.querySelector("[type=submit]");
  if (e.target.id === "phoneForm") {
    state.draft = readForm();
    if (!state.draft.agree) { $("#err").textContent = "Please accept the Terms & Conditions to continue."; $("#agree").focus(); return; }
    busy(btn, () => askCode(state.draft));
  }
  if (e.target.id === "otpForm") busy(btn, async () => {
    state.user = (await call("verify", { phone: state.login.phone, code: $("#code").value.trim() })).user;
    state.login = null;
    claimCart(state.user.phone); state.cart = getCart(); orderKey = ""; // not the last customer's items, on a shared phone
    await loadOrders();
    listenForPush();
    setAway(false); areaUntil = 0; // checked again below, for this log in
    const next = state.next, cameForDish = state.dish || state.cat; state.next = "";
    go(next || (state.table ? "menu" : "tables"));
    await openNotice({ everyTime: true }); // "Before you order": every log in, before anything else opens
    if (ORDERING_AREA_ON) await checkPlace(); // every log in
    if (!(await checkTableFree())) return; // someone else is at this table: the pop-up instead of today's special
    if (!cameForDish) showSpecial(true); // every log in, unless they just came from it to a dish
  });
});

/* ================= Placing the order and following it ================= */
let orderKey = ""; // stays the same if a tap has to be sent again, so it can't become two orders
/* a chime if the café cancels a fresh order while the customer is away from the page. With no order tracking,
   placing an order no longer asks for notifications; a browser that already allows them still hears about a cancellation. */
let sound;
function readyAlerts() { // runs inside the "Place order" tap, which browsers require before a page may play sound
  try { sound ||= new (window.AudioContext || window.webkitAudioContext)(); sound.resume(); } catch {}
}
/* web push: the server can reach this browser even after the site is closed */
async function pushSub() {
  try { return "serviceWorker" in navigator ? await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription() : null; } catch { return null; }
}
let pushing; // one subscription at a time, even when log in and page load both ask
function listenForPush() { return (pushing ||= subscribe().finally(() => { pushing = null; })); }
async function subscribe() {
  try {
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || Notification.permission !== "granted") return;
    const { pushKey } = await call("config");
    if (!pushKey) return; // the in-browser demo has no server to push from
    const reg = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    const key = Uint8Array.from(atob(pushKey.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    // the browser's push service can be slow to answer: give up after a while and try again on the next check
    const join = () => Promise.race([reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }), new Promise((_, no) => setTimeout(() => no(new Error("slow")), 15000))]);
    let sub = await reg.pushManager.getSubscription();
    if (sub && new Uint8Array(sub.options.applicationServerKey || []).join() !== key.join()) { await sub.unsubscribe(); sub = null; } // made with an old key
    sub ||= await join();
    await call("push", sub.toJSON());
    state.push = true;
  } catch {}
}
async function stopPush() { // on log out: this browser stops hearing about the orders
  const sub = await pushSub();
  state.push = false;
  try { await sub?.unsubscribe(); } catch {}
  return sub?.endpoint;
}
function chime() { // a bright two-note bell, "ding-dong"
  if (!sound) return;
  const t = sound.currentTime;
  [[1318.5, 0], [1046.5, .22]].forEach(([hz, at]) => {
    [[1, "triangle", .2], [2.76, "sine", .05], [5.4, "sine", .02]].forEach(([k, type, peak]) => { // a bell's overtones
      const tone = sound.createOscillator(), vol = sound.createGain();
      tone.type = type; tone.frequency.value = hz * k;
      vol.gain.setValueAtTime(0, t + at);
      vol.gain.linearRampToValueAtTime(peak, t + at + .008);
      vol.gain.exponentialRampToValueAtTime(.0005, t + at + (k === 1 ? 1.1 : .5));
      tone.connect(vol).connect(sound.destination);
      tone.start(t + at); tone.stop(t + at + 1.15);
    });
  });
}
/* a system notification (and chime) if the café has to cancel a fresh order while the customer is away from the site */
async function notify(title, body, tag, step, image) {
  const opts = { body, image, icon: "/images/logo-192.png", badge: "/images/logo-192.png", tag, renotify: true, vibrate: [90, 50, 90, 50, 200], data: { url: "/orders.html#order", step } };
  try { // phones only allow notifications through the service worker
    const reg = "serviceWorker" in navigator && (await navigator.serviceWorker.getRegistration("/"));
    if (reg) return await reg.showNotification(title, opts);
  } catch {}
  try { const n = new Notification(title, opts); n.onclick = () => { window.focus(); n.close(); }; } catch {}
}
function tellAway() { // only a cancellation is news now (there's no order tracking), while the customer is away from the page
  const o = state.order;
  if (!document.hidden || !o || o.status !== "cancelled" || !ORDER_NEWS[o.status] || Date.now() - new Date(o.placedAt) > OPEN_FOR) return;
  const key = "told-" + o.id;
  if (localStorage.getItem(key) === o.status) return;
  localStorage.setItem(key, o.status);
  chime();
  if (o.status !== "placed" && state.push) return; // with push on, the server sends this one, photo and all
  if (window.Notification?.permission !== "granted") return;
  const [title, body] = ORDER_NEWS[o.status](o), step = o.status === "cancelled" ? 9 : ["placed", "preparing", "ready"].indexOf(o.status);
  notify(title, body, "order-" + o.id, step, photoFor(o));
}
const photoFor = (o) => { const m = o.items.map((i) => MENU.find((d) => d.id === i.id)).find(Boolean); return m ? new URL(photoSrc(m.img), location.origin).href : undefined; };
document.addEventListener("visibilitychange", tellAway);
addEventListener("pagehide", tellAway);
/* the menu and its stock as they are now (kept as they were if it can't be read) */
const freshStock = () => api("menu").then((answer) => applyMenu(answer.menu)).catch(() => {});
/* Ordering only near the café: is this customer there? The server's yes lasts an hour (areaUntil); until then they order
   without being asked. Away, the page turns into the menu to look at. quiet: no pop-up. Resolves to true when they can order. */
let areaUntil = 0;
async function checkPlace(quiet = false) {
  const { left, away = false } = await (quiet ? checkAreaQuietly : checkArea)((location) => call("ordering-area", { location }));
  if (left) areaUntil = Date.now() + left;
  if ((left || away) && away !== isAway()) {
    setAway(away);
    if (!away) readTable();
    if (["menu", "cart", "tables"].includes(state.view)) go(away || state.table ? "menu" : "tables", false);
    else render();
  }
  return Boolean(left);
}
async function place() {
  readyAlerts();
  orderKey ||= crypto.getRandomValues(new Uint32Array(4)).join("-");
  if (ORDERING_AREA_ON && Date.now() > areaUntil - 5_000 && !(await checkPlace())) return; // not checked in the last hour: the cart stays as it is
  let done;
  const pass = tablePass(), tableKey = pass?.table === state.table ? pass.key : undefined; // the code from the table's QR
  const send = () => call("orders", { table: state.table, tableKey, people: state.people, items: lines().map(({ id, qty }) => ({ id, qty })), key: orderKey, reward: state.choice });
  try {
    try { done = await send(); } catch (e) {
      if (!isAreaProblem(e)) throw e;
      if (!(await checkPlace())) return; // the server wants a new check: the hour ran out, or the area was changed
      done = await send();
    }
  } catch (e) {
    if (e.code === "table_in_use") { orderKey = ""; tableInUse(state.table, e.message); return; } // someone else sat there first: the cart stays
    if (e.status === 403 && !isAreaProblem(e)) { // website ordering was just switched off, or this QR code has changed: the menu becomes look-only
      orderKey = "";
      if (tableKey) saveTablePass(null);
      await api("menu").then((answer) => applyMenu(answer.menu)).catch(() => {});
      readTable(); go("menu");
    }
    if (e.status === 409 && /^reward_/.test(e.code || "")) { // the reward needs a toss, spin or choice first, or just changed: show it as it is now
      orderKey = "";
      await loadOrders().catch(() => {});
      showRewards();
    } else if (e.status === 409) { // not enough stock (someone ordered it first): show the stock as it is now, then the message
      orderKey = "";
      await api("menu").then((answer) => applyMenu(answer.menu)).catch(() => {});
      state.cart = getCart(); saveCart(state.cart); render();
    }
    throw e;
  }
  orderKey = "";
  state.order = done.order; state.user = done.user;
  state.cart = {}; saveCart(state.cart);
  state.choice = {}; saveChoice();
  if (state.order.reward?.item) await freshStock(); // its free item came out of the stock
  go("status");
}
async function loadOrders() {
  const r = await call("orders");
  state.user = r.user; state.orders = r.orders; state.history = r.history || [];
  const id = state.order?.id;
  state.order = r.orders.find((o) => o.id === id) || r.orders.find(isFresh) || null;
}
async function refresh() {
  if (state.spinning) return;
  if (!state.push && window.Notification?.permission === "granted") listenForPush(); // keeps trying until this browser can take pushes
  const before = state.order;
  try { await loadOrders(); } catch { return; }
  if (state.spinning || !state.order || !before || state.order.id !== before.id) return;
  const isNewStatus = state.order.status !== before.status, isNewBill = state.order.total !== before.total; // the café took the service charge off, or put it back
  if (!isNewStatus && !isNewBill && state.order.isPaid === before.isPaid) return;
  if (isNewStatus) tellAway();
  if (state.view === "status") render();
  if (state.view === "menu") {
    const bar = $(".track");
    if (bar) bar.outerHTML = trackBar();
    if (isNewStatus && state.order.status === "cancelled") toast(`Order #${state.order.number} was cancelled by the café. You won't be charged for it.`);
  }
  if (isNewBill && state.order.status !== "cancelled") toast(`Your bill was updated. The total is now ${rs(state.order.total)}.`);
}

/* ================= The toss or spin for a reward, in the cart before ordering ================= */
let playing = null; // the reward being tossed or spun: { rule, slots, toss, busy }
const coin = (slots) => `<div class="coin" aria-hidden="true"><div class="coin__in" id="coinTurn">${slots.map((s, i) => `<span class="coin__face${i ? " coin__face--back" : ""}">${esc(s.label)}</span>`).join("")}</div></div>`;
const CLOSE = '<button class="play__x" data-act="playClose" aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>';
function openPlay(ruleId) {
  const rule = rewardRule(ruleId), slots = prizeSlots(rule);
  if (!slots.length) return toast(`${rule.name} has nothing in stock to win right now. Please ask our staff.`);
  playing = { rule, slots, toss: rule.play === "toss" && slots.length === 2 };
  const pop = document.createElement("div");
  pop.className = "play"; pop.id = "play";
  pop.innerHTML = `<div class="play__box spin" role="dialog" aria-modal="true" aria-labelledby="playTitle">${CLOSE}
    <h2 id="playTitle" tabindex="-1">${esc(spinTitle(rule))}</h2>
    <p>${playing.toss ? "Toss the coin. The side it lands on is yours, free." : "Spin the wheel. Whatever it lands on is yours, free."}</p>
    ${playing.toss ? coin(slots) : wheel(slots.map((s) => prizeName(s)))}
    <button class="btn btn--orange" data-act="playGo">${playing.toss ? "Toss the coin" : "Spin the wheel"}</button></div>`;
  document.body.append(pop); document.body.classList.add("play-open");
  $("#playTitle").focus();
}
function closePlay() {
  if (!playing || playing.busy) return;
  $("#play")?.remove(); document.body.classList.remove("play-open");
  playing = null;
  showRewards();
}
async function playGo(btn) {
  const p = playing;
  if (!p || p.busy) return;
  p.busy = true; btn.disabled = true;
  let answer;
  try { answer = await call("reward-spin", { rule: p.rule.id, items: lines().map(({ id, qty }) => ({ id, qty })) }); }
  catch (e) { p.busy = false; btn.disabled = false; return toast(e.message); }
  state.user = answer.user;
  const won = answer.prize, i = p.slots.findIndex((s) => String(s.id) === String(won.id)), calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  btn.hidden = true;
  if (i >= 0 && !calm) {
    if (p.toss) {
      const end = 360 * 5 + (i ? 180 : 0);
      await $("#coinTurn").animate([{ transform: "translateY(0) rotateX(0deg)" }, { transform: `translateY(-120px) rotateX(${end / 2}deg)`, offset: .5 }, { transform: `translateY(0) rotateX(${end}deg)` }], { duration: 2300, easing: "cubic-bezier(.3, .6, .4, 1)", fill: "forwards" }).finished;
    } else {
      const SLICE = 360 / p.slots.length, end = 360 * 6 - i * SLICE + (Math.random() - .5) * SLICE * .6;
      $(".play .wheel").classList.add("turning");
      await $("#wheelTurn").animate([{ transform: "rotate(0deg)" }, { transform: `rotate(${end}deg)` }], { duration: 5200, easing: "cubic-bezier(.12, .75, .1, 1)", fill: "forwards" }).finished;
      $(".play .wheel")?.classList.remove("turning");
    }
    await new Promise((r) => setTimeout(r, 700));
  }
  p.busy = false;
  if (playing === p) showWon(won, calm);
}
/* what was won: an item goes into the order, a pick asks which one, money off comes off the bill */
function showWon(prize, calm) {
  const box = $("#play .play__box"), choices = prizeChoices(prize), one = prize.kind === "item" ? choices[0] : null;
  if (!box) return;
  box.innerHTML = `${CLOSE}${one ? `<img class="spin__prize play__photo" src="${esc(photoSrc(one.img))}" alt="" onerror="this.remove()" />` : ""}
    <h2 id="playTitle" tabindex="-1">You won ${esc(prizeName(prize))}!</h2>
    <p>${prize.kind === "percent" ? `${prize.percent}% comes off this order's bill.` : prize.kind === "pick" ? "Pick the one you'd like. It's added to your order, free." : "It's added to your order, free."}</p>
    ${prize.kind === "pick" ? `<div class="rwd__choices">${choices.map((m) => `<button class="rwd__choice" data-act="rewardPick" data-id="${m.id}">${esc(m.name)}</button>`).join("")}</div>`
      : `<button class="btn btn--orange" data-act="playClose">${prize.kind === "percent" ? "Back to my order" : "Add to my order"}</button>`}`;
  $("#playTitle").focus({ preventScroll: true });
  if (!calm) confetti(box);
}
addEventListener("keydown", (e) => { if (e.key === "Escape" && playing) closePlay(); });
function confetti(box) {
  for (let i = 0; i < 36; i++) {
    const c = document.createElement("i");
    c.className = "confetti"; c.style.background = ["#e2763a", "#3e5a44", "#b4c6b0", "#f2b48a"][i % 4];
    box.append(c);
    const x = (Math.random() - .5) * 520, y = -60 - Math.random() * 160;
    c.animate([{ transform: "translate(0, 0)", opacity: 1 }, { transform: `translate(${x * .7}px, ${y}px) rotate(${x}deg)`, opacity: 1, offset: .4 }, { transform: `translate(${x}px, ${220 + y}px) rotate(${x * 3}deg)`, opacity: 0 }],
      { duration: 1500 + Math.random() * 900, easing: "cubic-bezier(.2,.7,.4,1)" }).onfinish = () => c.remove();
  }
}

async function openTable(n) {
  state.table = n;
  if (!(await checkTableFree())) return; // someone else is sitting there: back to the tables, with the pop-up
  go(state.fromCart ? "cart" : "menu");
}

/* One customer per table (Hari, 2026-12-17): once a table has an order from someone, only they can order there until
   everyone has paid or staff clear it. Asked after a scan, a log in or picking a table; the server checks again on the order.
   false: the table is taken, and the pop-up is showing. */
async function checkTableFree() {
  if (!state.user || !canOrderHere()) return true;
  const before = state.inUse.join();
  try { state.inUse = (await call("tables-in-use")).inUse || []; } catch { return true; } // can't ask now: the order is checked anyway
  if (state.view === "tables" && state.inUse.join() !== before) render(); // website ordering on: the tables in use show as taken
  if (!state.inUse.includes(state.table)) return true;
  tableInUse(state.table);
  return false;
}
/* the table is taken: drop it (with website ordering off, its QR code too, so the menu says to scan a table), then say why */
function tableInUse(n, message) {
  if (!state.inUse.includes(n)) state.inUse.push(n);
  if (tablePass()?.table === n) saveTablePass(null);
  state.table = 0; state.people = 0; remember(0); // the number of people was for that table
  go(WEB_ORDERING ? "tables" : "menu");
  document.querySelector(".table-in-use-popup")?.remove();
  const box = document.createElement("dialog");
  box.className = "area table-in-use-popup";
  box.setAttribute("aria-labelledby", "tableInUseTitle");
  box.innerHTML = `<span class="area__icon">${TABLE_TAKEN_ICON}</span>
    <h2 id="tableInUseTitle">Table ${n} is already in use</h2>
    <p>${esc(message?.replace(/^Table \d+ is already in use\. /, "") || "Please choose another table.")}</p>
    <div class="area__btns"><button class="btn btn--orange" type="button" data-close-table-popup>OK</button></div>`;
  box.addEventListener("click", (e) => { if (e.target.closest("[data-close-table-popup]")) box.close(); });
  box.addEventListener("close", () => box.remove());
  document.body.append(box);
  box.showModal();
}
const TABLE_TAKEN_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10h16M6 10v9M18 10v9M8 6h8"/><path d="M3 3l18 18"/></svg>';

/* logged out or account deleted: the next person on this phone starts with an empty cart and their own location check */
function leaveCart() { setAway(false); areaUntil = 0; emptyCart(); state.cart = {}; state.people = 0; state.choice = {}; saveChoice(); try { sessionStorage.removeItem("kaapi-people"); } catch {} orderKey = ""; paintCart(state.cart); }

/* ================= Clicks ================= */
const actions = {
  resend: (b) => busy(b, () => askCode(state.draft)).then(() => state.login && countdown()),
  renumber: () => { state.login = null; render(); },
  tables: () => { state.table = 0; go("tables"); checkTableFree(); }, // fresh list of the tables in use
  menu: () => go("menu"),
  here: (b) => busy(b, () => checkPlace()), // away: "I'm at the cafe now"
  cats: (b) => showCats(b.getAttribute("aria-expanded") !== "true"),
  cart: () => go("cart"),
  profile: async () => { if (state.user) await loadOrders().catch(() => {}); go("profile"); },
  browse: () => go("menu"),
  cartTable: () => { state.table = 0; go("tables"); state.fromCart = true; },
  checkout: (b) => {
    if (!state.user) { go("login"); state.next = "cart"; }
    else if (!state.table) { go("tables"); state.fromCart = true; }
    else if (!needsReward() && !needsPeople()) busy(b, place);
  },
  place: (b) => { if (!needsReward() && !needsPeople()) busy(b, place); },
  morePeople: () => changePeople(1),
  fewerPeople: () => changePeople(-1),
  track: () => go("status"),
  rewardPlay: (b) => openPlay(b.dataset.rule),
  playGo: (b) => playGo(b),
  playClose: () => closePlay(),
  rewardFirst: (b) => { state.choice.first = b.dataset.first || undefined; saveChoice(); if (b.dataset.first === "spin") openPlay(FIRST_ORDER); else showRewards(); },
  rewardBig: (b) => { state.choice.big = b.dataset.big || undefined; saveChoice(); if (b.dataset.big === "spin") openPlay(BIG_ORDER); else showRewards(); },
  rewardPick: (b) => { state.choice.pick = b.dataset.id; saveChoice(); if (playing) closePlay(); else showRewards(); toast(`${findItem(b.dataset.id)?.name || "Your pick"} added to your order, free`); },
  rewardRepick: () => { state.choice.pick = undefined; saveChoice(); showRewards(); },
  rewardSkip: (b) => { state.choice.skip = b.dataset.rule; saveChoice(); showRewards(); toast(`${rewardRule(b.dataset.rule)?.name || "Your reward"} is kept for a later order.`); },
  rewardUnskip: () => { state.choice.skip = undefined; saveChoice(); showRewards(); },
  google: () => window.open(GOOGLE_REVIEW_URL, "_blank", "noopener"),
  again: () => { state.table ||= state.order.table; go("menu"); },
  reorder: () => {
    if (!canOrderHere()) { go("menu"); return; } // the menu says why
    const o = state.orders[0];
    o.items.forEach((i) => { if (findItem(i.id)) state.cart[i.id] = Math.min((state.cart[i.id] || 0) + i.qty, 20); });
    saveCart(state.cart); orderKey = "";
    go("cart"); toast("Added your last order to the cart");
  },
  past: () => {
    state.allPast = !state.allPast; render();
    $(".me").classList.add("me--still"); // the loyalty bars do not fill up again
    $(".past-more").focus({ preventScroll: true });
    if (!state.allPast) $("#pastTitle").scrollIntoView({ block: "center" }); // the list got shorter: back to its top
  },
  // a past order's bill opens under it (one at a time); a second tap closes it
  pastBill: (b) => {
    const id = b.dataset.id;
    state.openBill = state.openBill === id ? "" : id; render();
    $(".me").classList.add("me--still");
    $$("[data-act=pastBill]").find((x) => x.dataset.id === id)?.focus({ preventScroll: true });
  },
  sure: () => { state.sure = true; render(); $(".bye .btn")?.focus(); },
  keep: () => { state.sure = false; render(); $(".me__delete")?.focus(); },
  erase: async (b) => {
    b.disabled = true;
    try { await call("account-delete", {}); await stopPush(); } catch (e) { b.disabled = false; return toast(e.message); }
    Object.assign(state, { user: null, order: null, orders: [], login: null, draft: null, next: "", table: 0, sure: false });
    leaveCart();
    try { sessionStorage.removeItem("kaapi-table"); } catch {}
    go("login"); toast("Your account has been deleted");
  },
  logout: async () => {
    try { await call("logout", { endpoint: await pushSub().then((s) => s?.endpoint) }); await stopPush(); } catch (e) { return toast(e.message); }
    Object.assign(state, { user: null, order: null, orders: [], login: null, draft: null, next: "", table: 0 });
    leaveCart();
    try { sessionStorage.removeItem("kaapi-table"); } catch {}
    go("login");
  },
};
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-act],[data-qty],[data-table],[data-jump]");
  if (t?.dataset.qty) changeQty(t.dataset.id, Number(t.dataset.qty));
  else if (t?.dataset.table) {
    $$(".table").forEach((b) => b.classList.toggle("picked", b === t));
    setTimeout(() => { if (state.view === "tables" && t.isConnected) openTable(Number(t.dataset.table)); }, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 420);
  } else if (t?.dataset.jump) { e.preventDefault(); showCats(false); const f = $("#find"); if (f.value) { f.value = ""; findItems(""); } smooth.scrollTo(document.getElementById(t.dataset.jump), { duration: 0.9 }); }
  else if (t) {
    if (t.tagName === "A") { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); }
    actions[t.dataset.act]?.(t);
  }
  const nav = $("#nav"), burger = $("#burger");
  const open = e.target.closest("#burger") ? !nav.classList.contains("open") : nav.classList.contains("open") && Boolean(e.target.closest("#nav"));
  nav.classList.toggle("open", open);
  burger.setAttribute("aria-expanded", open);
});
addEventListener("popstate", (e) => { readTable(); go(e.state?.view || fromHash() || (state.table ? "menu" : "tables"), false); });
addEventListener("pageshow", (e) => { if (e.persisted) { savedForm(); state.cart = getCart(); if (state.view) render(); } });

/* ================= Start ================= */
function readTable() {
  const n = Number(new URLSearchParams(location.search).get("table"));
  // website ordering off: only the table whose QR was scanned in this tab
  state.table = !WEB_ORDERING ? tablePass()?.table || 0 : isTable(n) ? n : remembered(); // a removed table's old link falls back to choosing a table
}
/* A table's QR sticker opens orders.html?table=10&key=…: the table and its code are kept until this tab is closed,
   and the code leaves the address bar. With website ordering off, the server checks the code first.
   true: a table's QR was just scanned, and its code is fine. */
async function readTableQr() {
  const url = new URL(location.href), table = Number(url.searchParams.get("table")), key = (url.searchParams.get("key") || "").slice(0, 40);
  if (!url.searchParams.has("key")) return false;
  url.searchParams.delete("key");
  history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  if (!isTable(table) || !key) return false;
  saveTablePass({ table, key });
  if (WEB_ORDERING) return true;
  try { await call("table-pass", { table, tableKey: key }); }
  catch (e) { if (e.status === 400 || e.status === 403) { saveTablePass(null); toast(e.message); return false; } } // the server can't be reached: it checks again on the order
  return true;
}
/* the table picked earlier in this tab, so the cart still knows it after a visit to the home page */
function remember(n) { try { sessionStorage.setItem("kaapi-table", n); } catch {} }
function remembered() { try { const n = Number(sessionStorage.getItem("kaapi-table")); return isTable(n) ? n : 0; } catch { return 0; } }
const HASH = { cart: "cart", profile: "profile", tables: "tables", status: "order" };
const fromHash = () => ["cart", "profile", "tables", "status"].find((v) => location.hash === "#" + HASH[v]);
let retrying;
async function start() {
  await loadMenu();        // the menu, prices and table count from Supabase
  state.cart = getCart();  // drops anything that is no longer on the menu
  state.draft ||= savedForm();
  const scanned = await readTableQr();
  readTable();
  state.cat = new URLSearchParams(location.search).get("cat") || "";
  state.dish = new URLSearchParams(location.search).get("dish") || "";
  const cameForDish = state.dish || state.cat;
  let me;
  try {
    me = await call("me");
    state.user = me.user;
    areaUntil = Date.now() + (me.areaLeft || 0);
    if (scanned || !me.user || me.areaLeft) setAway(false);
    if (me.user) { claimCart(me.user.phone); state.cart = getCart(); await loadOrders(); listenForPush(); }
  } catch {
    // the café's server is out of reach for now: wait calmly and open by itself as soon as it answers
    clearTimeout(retrying);
    if (!$(".hold")) app.innerHTML = `<div class="hold" role="status"><span class="hold__cup" aria-hidden="true">${CUP}</span><h1>Getting things ready</h1><p>This opens by itself in a moment.</p><button class="hold__now" id="retry">Try now</button></div>`;
    $("#retry").onclick = () => { clearTimeout(retrying); start(); };
    retrying = setTimeout(start, 4000);
    return;
  }
  go(fromHash() || (!canOrderHere() ? "menu" : !state.user ? "login" : state.table ? "menu" : "tables"), false);
  history.replaceState({ view: state.view }, "");
  await openNotice(); // "Before you order": once per visit, before anything else opens
  if (ORDERING_AREA_ON && state.user && !me.areaLeft) {
    if (scanned) await checkPlace(); // already logged in: there is no log in to ask at
    else checkPlace(true); // opened without a scan: no pop-up, but away from the café it's the menu only
  }
  if (!(await checkTableFree())) return; // someone else is at this table: the pop-up instead of today's special
  if (!cameForDish && ["menu", "tables"].includes(state.view)) showSpecial(false); // once per visit; not over the login or the cart
}
start();
if (window.Notification?.permission === "granted" && "serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {}); // ready to notify from the first visit after allowing
