/* The table's final bill (the INVOICE), as ESC/POS commands for the BOT printer ("Print on BOT", and on every payment in
   the admin; 045_bill-prints.sql). Laid out like the café's own till invoice: the café's name, address, GSTIN and phone,
   the bill, table, customer and PAX, the items, then Sub Total, money off, Service Charge, the Tax Summary in paise with a
   Round off, and PAY. Every order of the table goes on one bill, the same dish on one line, add-ons under their dish and
   reward items as FREE. The website keeps whole rupees, so the tax is worked out again exactly here and the Round off
   brings it back to the total that was charged. */
import { CHARGES, FIRST_ORDER } from "../menu-data.js";
import { plain, wrap, kotLineWidth } from "./KitchenKotTicket.js";

const ESC = 0x1b, GS = 0x1d;
const INIT = [ESC, 0x40], LEFT = [ESC, 0x61, 0], CENTRE = [ESC, 0x61, 1];
const BOLD_ON = [ESC, 0x45, 1], BOLD_OFF = [ESC, 0x45, 0];
const NORMAL = [GS, 0x21, 0x00], BIG = [GS, 0x21, 0x11]; // normal, double width and height
const CUT = [GS, 0x56, 0x42, 0x00];

/* each number once: a table's orders share one bill number (051_one-bill-per-table.sql) */
const numbersText = (all) => { const list = [...new Set(all)]; return list.length > 3 ? `${list[0]} to ${list[list.length - 1]}` : list.join(", "); };
const rewardName = (rule) => (rule === FIRST_ORDER ? "First order" : rule === "big" ? "Big order" : `Reward ${String(rule).replace(/^r/, "")}`);
const offLabel = (o) => (o.reward_rule ? `${rewardName(o.reward_rule)} ${o.discount_percent}% off` : `${o.used_reward ? "Loyalty" : "Offer"} ${o.discount_percent}% off`);
const ist = (ms, options) => new Date(ms).toLocaleString("en-GB", { timeZone: "Asia/Kolkata", ...options });
const clock = (ms) => ist(ms, { hour: "2-digit", minute: "2-digit" });

/* The bill's lines for these order rows (Supabase orders with order_items), oldest first. Cancelled ones are left out. */
export function billFor(rows) {
  const orders = rows.filter((o) => o.status !== "cancelled" && o.placed_at).sort((a, b) => Date.parse(a.placed_at) - Date.parse(b.placed_at));
  if (!orders.length) return null;
  const lines = [];
  const add = (name, qty, amount, isAddOn, isFree) => {
    const same = lines.find((l) => l.name === name && l.isAddOn === isAddOn && l.isFree === isFree && (isFree || l.amount / l.qty === amount / qty));
    if (same) { same.qty += qty; same.amount += amount; } else lines.push({ name, qty, amount, isAddOn, isFree });
  };
  for (const o of orders) {
    const freeLeft = [{ name: o.free_dessert_name, price: o.dessert_off }, { name: o.free_drink_name, price: o.drink_off }].filter((f) => f.name);
    for (const i of [...(o.order_items || [])].sort((a, b) => a.id - b.id)) {
      const isAddOn = String(i.menu_item_id).includes("~");
      let qty = i.quantity;
      const oldFree = !isAddOn ? freeLeft.findIndex((f) => f.name === i.item_name && f.price === i.unit_price) : -1;
      if (oldFree >= 0) { freeLeft.splice(oldFree, 1); qty -= 1; add(i.item_name, 1, 0, false, true); }
      if (qty > 0) add(isAddOn ? `+ ${i.item_name.replace(/ for .*/, "")}` : i.item_name.replace(/ \(FREE\)$/, ""), qty, i.unit_price * qty, isAddOn, i.unit_price === 0 && !isAddOn);
    }
  }
  const sum = (list, f) => list.reduce((t, o) => t + (Number(f(o)) || 0), 0);
  const offs = new Map();
  for (const o of orders) if (o.discount > 0) offs.set(offLabel(o), (offs.get(offLabel(o)) || 0) + o.discount);
  const first = orders[0], start = Date.parse(first.placed_at);
  // the charges in paise, the way the till works them out: service charge on the food after money off, GST on both
  let exactService = 0, exactCgst = 0, exactSgst = 0;
  for (const o of orders) {
    const food = o.subtotal - (o.dessert_off || 0) - (o.drink_off || 0) - (o.discount || 0);
    const service = o.service_charge > 0 ? food * CHARGES.service / 100 : 0;
    if (o.cgst > 0) exactCgst += (food + service) * CHARGES.cgst / 100;
    if (o.sgst > 0) exactSgst += (food + service) * CHARGES.sgst / 100;
    exactService += service;
  }
  const paise = (n) => Math.round(n * 100) / 100;
  const methods = [...new Set(orders.filter((o) => o.paid_at).map((o) => (o.payment_split && Object.keys(o.payment_split).length > 1 ? "Split" : o.payment_method)).filter(Boolean))];
  return {
    date: `${ist(start, { day: "2-digit" })}-${ist(start, { month: "short" })}-${ist(start, { year: "numeric" })}`,
    time: clock(start), // the first order's
    billNumbers: numbersText(orders.map((o) => o.running_bill_number ?? o.bill_number ?? o.order_number)),
    kotNumbers: numbersText(orders.map((o) => o.bill_number ?? o.order_number)),
    customers: [...new Set(orders.map((o) => o.customer_name).filter(Boolean))].join(", "),
    table: first.table_number,
    people: Math.max(0, ...orders.map((o) => o.people_count || 0)) || null,
    lines,
    itemCount: lines.filter((l) => !l.isAddOn).reduce((n, l) => n + l.qty, 0),
    totalQty: lines.reduce((n, l) => n + l.qty, 0), // add-ons and free items too, as on the till
    subtotal: sum(orders, (o) => o.subtotal - (o.dessert_off || 0) - (o.drink_off || 0)),
    offLines: [...offs].map(([label, amount]) => ({ label, amount })),
    serviceCharge: sum(orders, (o) => o.service_charge), cgst: sum(orders, (o) => o.cgst), sgst: sum(orders, (o) => o.sgst),
    total: sum(orders, (o) => o.total),
    paid: sum(orders.filter((o) => o.paid_at), (o) => o.total),
    paidBy: methods.length === 1 ? methods[0] : methods.length ? "Split" : "",
    exactService: paise(exactService), exactCgst: paise(exactCgst), exactSgst: paise(exactSgst),
  };
}

/* bill: from billFor. cafe: { name, address, phone, gstNumber } (Settings > Café details). width: letters on one line */
export const FALLBACK_GSTIN = "29BHHPS8028K1ZM"; // until a GST number is saved in Settings > Café details
export function kitchenBillTicket(bill, { width = kotLineWidth(80), cafe = null } = {}) {
  const out = [];
  const cmd = (...cmds) => cmds.forEach((c) => out.push(...c));
  const text = (s) => out.push(...Buffer.from(plain(s) + "\n", "ascii"));
  const rule = () => text("-".repeat(width));
  const centre = (s) => wrap(s, width).forEach((l) => text(l.padStart(Math.floor((width + l.length) / 2))));
  const pair = (left, end) => {
    left = plain(left); end = plain(end);
    if (left.length + 1 + end.length <= width) return text(left + end.padStart(width - left.length));
    text(left); wrap(end, width).forEach((l) => text(l.padStart(width)));
  };
  const rs = (n) => Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const QTY = width < 40 ? 4 : 6, AMT = width < 40 ? 9 : 10, NAME = width - QTY - AMT;
  const row = (name, qty, amt, indent = 0) => {
    const [firstLine, ...more] = wrap(name, NAME - 1 - indent, 2).map((l) => " ".repeat(indent) + l);
    text(firstLine.padEnd(NAME) + String(qty).padStart(QTY) + String(amt).padStart(AMT));
    more.forEach(text);
  };

  // the café
  cmd(INIT, CENTRE); text("INVOICE");
  cmd(BIG, BOLD_ON); text(plain(cafe?.name || "Demo Cafe").slice(0, Math.floor(width / 2))); cmd(NORMAL, BOLD_OFF);
  cmd(LEFT);
  if (cafe?.address) centre(cafe.address);
  centre(`GSTIN : ${cafe?.gstNumber || FALLBACK_GSTIN}`);
  if (cafe?.phone) centre(`Phone: ${cafe.phone}`);
  rule();
  // the bill
  const isTakeaway = bill.table === 0; // a walk-in takeaway (046_walk-in-orders.sql)
  pair(`Bill No: ${bill.billNumbers}`, isTakeaway ? "Takeaway" : `Table No: T${bill.table}`);
  pair(`Date: ${bill.date}`, `Time: ${bill.time}`);
  pair(bill.customers ? `Customer: ${bill.customers}` : "", bill.people ? `PAX: ${bill.people}` : "");
  rule();
  centre(isTakeaway ? "TAKEAWAY" : `TABLE T${bill.table}`);
  rule();
  text("ITEM".padEnd(NAME) + "QTY".padStart(QTY) + "AMT".padStart(AMT));
  rule();
  for (const l of bill.lines) row(l.name, l.qty, l.isFree ? "FREE" : rs(l.amount), l.isAddOn ? 2 : 0);
  rule();
  pair(`Total Qty: ${bill.totalQty}`, `Sub Total: ${rs(bill.subtotal)}`);
  for (const off of bill.offLines) pair(off.label, `-${rs(off.amount)}`);
  if (bill.exactService) pair("Service Charge", rs(bill.exactService));
  // the tax, in paise
  const tax = bill.exactCgst + bill.exactSgst;
  if (tax) {
    centre("Tax Summary");
    rule();
    text("TAX".padEnd(NAME) + "RATE".padStart(QTY) + "AMT".padStart(AMT));
    rule();
    if (bill.exactCgst) text("CGST".padEnd(NAME) + `${CHARGES.cgst}%`.padStart(QTY) + rs(bill.exactCgst).padStart(AMT));
    if (bill.exactSgst) text("SGST".padEnd(NAME) + `${CHARGES.sgst}%`.padStart(QTY) + rs(bill.exactSgst).padStart(AMT));
    rule();
    pair("Total Tax", rs(tax));
  }
  const roundOff = Math.round((bill.total - (bill.subtotal - bill.offLines.reduce((t, o) => t + o.amount, 0) + bill.exactService + tax)) * 100) / 100;
  if (roundOff) pair("Round off", `${roundOff > 0 ? "+" : ""}${rs(roundOff)}`);
  rule();
  cmd(CENTRE, BIG, BOLD_ON); text(`PAY: ${rs(bill.total)}`); cmd(NORMAL, BOLD_OFF, LEFT);
  rule();
  // what has been paid
  if (bill.paid > 0 && bill.paid < bill.total) { pair("Paid already", `-${rs(bill.paid)}`); cmd(BOLD_ON); pair("Balance", rs(bill.total - bill.paid)); cmd(BOLD_OFF); rule(); }
  else if (bill.paid > 0) { cmd(CENTRE, BOLD_ON); text(`PAID${bill.paidBy ? ` BY ${bill.paidBy.toUpperCase()}` : ""}`); cmd(BOLD_OFF, LEFT); rule(); }
  text(""); text(""); text("");
  cmd(CUT);
  return Buffer.from(out);
}
