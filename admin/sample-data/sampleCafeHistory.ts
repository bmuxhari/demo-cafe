/* 30 days of made-up orders, customers, payments and complaints, so Dashboard, Payments, Refunds,
   Customers and Reports have something real-looking to show before Supabase is connected.
   Items, prices and discounts come from the real menu and rules in menu-data.js.
   The same numbers come out every time (fixed random seed), so screenshots and tests stay stable. */
import { MENU, STARS_NEEDED, STAR_MIN_ORDER, TABLES, discountFor } from "../../menu-data.js";
import type { OrderReward } from "../live-orders/useLiveOrders";
import { createSampleStore } from "./sampleStore";

export type PaymentMethod = "UPI" | "Cash" | "Card";
export type PaymentSplit = Partial<Record<PaymentMethod, number>>;
export type PaymentStatus = "paid" | "waiting" | "refunded" | "cancelled"; // cancelled: by the owner or a manager, never paid (014_order-cancel.sql)
export type HistoryOrderItem = { id: string; name: string; category: string; price: number; qty: number };
export type HistoryOrder = {
  id: string;
  number: number;     // the bill number
  kotNumber?: number; // real bills: the kitchen ticket's number, from 1 each day
  kotNumbers?: number[];   // a bill of several orders (a table's visit, 051): every order's kitchen number
  orders?: HistoryOrder[]; // …and its orders, oldest first (cancelled ones too); groupBills in usePaymentsData.ts
  table: number;
  peopleCount?: number | null; // real bills: how many were at the table
  customerPhone: string;
  customerName: string;
  isInactiveCustomer?: boolean; // real bills: the customer has since deleted their account (the name stays)
  items: HistoryOrderItem[];
  subtotal: number;
  freeDrinkName?: string | null; // real bills: the drink that came off with drink stars
  drinkOff?: number;
  freeDessertName?: string | null; // real bills: the dessert that came off with dessert stars
  reward?: OrderReward | null; // real bills: the reward used (040_rewards.sql)
  dessertOff?: number;
  percent: number;
  usedReward: boolean;
  discount: number;
  serviceCharge?: number; // real bills: added after the discounts (033_gst-and-daily-bills.sql)
  cgst?: number;
  sgst?: number;
  total: number;
  placedAt: number;
  paymentMethod: PaymentMethod | null; // null while waiting to pay
  paymentSplit?: PaymentSplit | null;  // real bills paid by more than one method, e.g. { UPI: 200, Cash: 100 } (042_split-payments.sql)
  paymentEdit?: { at: number; by: string | null; reason: string } | null; // the last time the payment was changed on Payments (044_payment-edits.sql)
  paymentStatus: PaymentStatus;
  refundedAmount: number;
  starEarned: boolean;
  cancelReason?: string | null;  // real bills: why the order was cancelled
  cancelledBy?: string | null;   // …and who cancelled it
  cancelledAt?: number | null;
};
export type SampleCustomer = { phone: string; name: string; since: number };

export type ComplaintReason = "Item ran out" | "Wrong item" | "Food quality" | "Waited too long" | "Charged twice" | "Other";
export type ComplaintStatus = "open" | "refunded" | "closed";
export type SampleComplaint = {
  id: string;
  orderNumber: number;
  table: number;
  customerName: string;
  createdAt: number;
  reason: ComplaintReason;
  note: string;
  amountAsked: number;
  status: ComplaintStatus;
  refundedAmount: number;
  refundMethod?: PaymentMethod;
  closeNote?: string;
};

const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;

// The first 8 are regulars and come more often. Names from the Live orders sample are here too.
const CUSTOMER_NAMES = [
  "Vikram", "Meera", "Rohan", "Arjun", "Sneha", "Ananya", "Priya", "Karan",
  "Divya", "Aditya", "Kavya", "Rahul", "Nikhil", "Pooja", "Siddharth", "Lakshmi",
  "Harsha", "Deepa", "Manoj", "Shruti", "Varun", "Nandini", "Tejas", "Aishwarya",
  "Suresh", "Ritu", "Gautham", "Bhavana", "Imran", "Farah", "Joseph", "Neha",
];

// Busier at breakfast, lunch and evening (8 am to 10 pm)
const HOUR_WEIGHTS: [hour: number, weight: number][] = [
  [8, 3], [9, 5], [10, 5], [11, 4], [12, 4], [13, 6], [14, 6], [15, 4], [16, 4], [17, 5], [18, 7], [19, 8], [20, 7], [21, 4], [22, 2],
];
// Coffee sells most
const CATEGORY_WEIGHTS: Record<string, number> = {
  "hot-coffee": 10, "iced-coffee": 10, frappes: 4, matcha: 4, shakes: 3, mocktails: 3, tea: 3, breakfast: 4,
  "soups-salads": 2, appetizers: 4, sandwiches: 4, burgers: 3, pide: 3, pasta: 4, mains: 3, desserts: 6, breads: 1,
};

// Small fixed-seed random number maker (mulberry32): same seed, same numbers
function makeRandom(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}
function pickWeighted<Item>(random: () => number, entries: [Item, number][]) {
  let roll = random() * entries.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [item, weight] of entries) { roll -= weight; if (roll <= 0) return item; }
  return entries[entries.length - 1][0];
}

export const startOfDay = (time: number) => { const date = new Date(time); date.setHours(0, 0, 0, 0); return date.getTime(); };

function buildSampleHistory(now: number) {
  const random = makeRandom(2026);
  const todayStart = startOfDay(now);
  const customers: SampleCustomer[] = CUSTOMER_NAMES.map((name, index) => ({
    name,
    phone: `9${String(845_000_000 + index * 7_919_311).slice(0, 9)}`,
    since: todayStart - (index < 8 ? 120 + index * 9 : 2 + Math.floor(random() * 70)) * DAY,
  }));
  const customerWeights = customers.map((customer, index): [SampleCustomer, number] => [customer, index < 8 ? 5 : 1]);
  const itemsByCategory = new Map<string, typeof MENU>();
  for (const item of MENU) itemsByCategory.set(item.cat, [...(itemsByCategory.get(item.cat) ?? []), item]);
  const categoryEntries = Object.entries(CATEGORY_WEIGHTS) as [string, number][];

  const orders: HistoryOrder[] = [];
  for (let daysAgo = 29; daysAgo >= 0; daysAgo--) {
    const dayStart = todayStart - daysAgo * DAY;
    const weekday = new Date(dayStart).getDay();
    const orderCount = 20 + (weekday === 0 || weekday === 6 ? 12 : 0) + Math.floor(random() * 9);
    const dayOrders: HistoryOrder[] = [];
    for (let index = 0; index < orderCount; index++) {
      const hour = pickWeighted(random, HOUR_WEIGHTS);
      const placedAt = dayStart + hour * 60 * MINUTE + Math.floor(random() * 60) * MINUTE;
      // Today: only orders from before the last hour (the Live orders sample covers the last hour)
      if (daysAgo === 0 && placedAt > now - 50 * MINUTE) continue;
      const customer = customers.filter((candidate) => candidate.since <= placedAt).length
        ? pickWeighted(random, customerWeights.filter(([candidate]) => candidate.since <= placedAt))
        : customers[0];
      // Most orders are 1 to 4 items; about 1 in 25 is a big group table
      const lineCount = random() < .04 ? 9 + Math.floor(random() * 8) : 1 + Math.floor(random() * random() * 5);
      const items: HistoryOrderItem[] = [];
      for (let line = 0; line < lineCount; line++) {
        const categoryItems = itemsByCategory.get(pickWeighted(random, categoryEntries))!;
        const menuItem = categoryItems[Math.floor(random() * categoryItems.length)];
        const existing = items.find((item) => item.id === menuItem.id);
        if (existing) existing.qty++;
        else items.push({ id: menuItem.id, name: String(menuItem.name), category: menuItem.cat, price: Number(menuItem.price), qty: random() < .25 ? 2 : 1 });
      }
      const subtotal = items.reduce((sum, item) => sum + item.price * item.qty, 0);
      dayOrders.push({
        id: "", number: 0, table: 1 + Math.floor(random() * TABLES),
        customerPhone: customer.phone, customerName: customer.name,
        items, subtotal, percent: 0, usedReward: false, discount: 0, total: subtotal, placedAt, // discount worked out below
        paymentMethod: pickWeighted<PaymentMethod>(random, [["UPI", 68], ["Cash", 22], ["Card", 10]]),
        paymentStatus: "paid", refundedAmount: 0, starEarned: false,
      });
    }
    orders.push(...dayOrders.sort((a, b) => a.placedAt - b.placedAt));
  }

  // Offers, stars and rewards, in time order, the same way server/api.js does it when an order is placed:
  // a waiting reward is always used on the next order; one star per order from ₹199; 6 stars in a month = a reward
  const loyalty = new Map<string, { month: number; stars: number; rewards: number }>();
  for (const order of orders) {
    const date = new Date(order.placedAt), month = date.getFullYear() * 12 + date.getMonth();
    const customer = loyalty.get(order.customerPhone) ?? { month, stars: 0, rewards: 0 };
    if (customer.month !== month) { customer.month = month; customer.stars = 0; }
    const { percent, usedReward, discount } = discountFor(order.subtotal, order.placedAt);
    if (usedReward) customer.rewards--;
    Object.assign(order, { percent, usedReward, discount, total: order.subtotal - discount });
    if (order.total >= STAR_MIN_ORDER) {
      order.starEarned = true;
      customer.stars++;
      if (customer.stars >= STARS_NEEDED) { customer.stars = 0; customer.rewards++; }
    }
    loyalty.set(order.customerPhone, customer);
  }
  orders.forEach((order, index) => { order.number = 101 + index; order.id = `history-${order.number}`; });

  // The latest few of today are still waiting to pay at the counter
  orders.filter((order) => order.placedAt >= todayStart).slice(-3).forEach((order) => { order.paymentStatus = "waiting"; order.paymentMethod = null; });

  // Complaints: two open today, three refunded and one closed in the past week
  // An order from that day (or the day before, if that day has no paid orders yet, e.g. early morning)
  const usedOrderIds = new Set<string>();
  const pickOrder = (daysAgo: number, position: number): HistoryOrder => {
    for (let day = daysAgo; day < 30; day++) {
      const dayOrders = orders.filter((order) => startOfDay(order.placedAt) === todayStart - day * DAY && order.paymentStatus === "paid" && !usedOrderIds.has(order.id));
      if (dayOrders.length === 0) continue;
      const order = dayOrders[Math.min(position, dayOrders.length - 1)];
      usedOrderIds.add(order.id);
      return order;
    }
    return orders[0];
  };
  const complaintPlans: [daysAgo: number, position: number, reason: ComplaintReason, note: string, status: ComplaintStatus, wholeOrder: boolean][] = [
    [0, 4, "Item ran out", "Paid for a croissant but the kitchen had none left.", "open", false],
    [0, 9, "Waited too long", "Food came 40 minutes after ordering. Asking for money back on the main.", "open", false],
    [1, 6, "Wrong item", "Got an iced latte instead of a hot one.", "refunded", false],
    [3, 12, "Charged twice", "UPI showed two payments for one order.", "refunded", true],
    [5, 3, "Food quality", "Pasta was cold.", "refunded", false],
    [6, 8, "Other", "Asked for less sugar; customer happy after we remade it.", "closed", false],
  ];
  const complaints: SampleComplaint[] = complaintPlans.map(([daysAgo, position, reason, note, status, wholeOrder], index) => {
    const order = pickOrder(daysAgo, position);
    const amountAsked = wholeOrder ? order.total : Math.max(...order.items.map((item) => item.price));
    if (status === "refunded") { order.refundedAmount = amountAsked; if (wholeOrder) order.paymentStatus = "refunded"; }
    return {
      id: `complaint-${index + 1}`, orderNumber: order.number, table: order.table, customerName: order.customerName,
      createdAt: Math.min(order.placedAt + 25 * MINUTE, now), reason, note, amountAsked, status,
      refundedAmount: status === "refunded" ? amountAsked : 0,
      refundMethod: status === "refunded" ? order.paymentMethod ?? "UPI" : undefined,
      closeNote: status === "closed" ? "Remade the drink, no refund needed." : undefined,
    };
  });

  return { customers, orders, complaints };
}

export const sampleHistoryStore = createSampleStore(() => buildSampleHistory(Date.now()));

/* Handy sums used by several pages */
export const rupees = (amount: number) => "₹" + Math.round(amount).toLocaleString("en-IN");
export const shortDate = (time: number) => new Date(time).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
export const clockTime = (time: number) => new Date(time).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
export function dayAndTime(time: number, now = Date.now()) {
  const daysAgo = Math.round((startOfDay(now) - startOfDay(time)) / DAY);
  const day = daysAgo === 0 ? "Today" : daysAgo === 1 ? "Yesterday" : shortDate(time);
  return `${day}, ${clockTime(time)}`;
}
export const paidAmount = (order: HistoryOrder) => (order.paymentStatus === "waiting" ? 0 : order.total - order.refundedAmount);
export { DAY, MINUTE };
