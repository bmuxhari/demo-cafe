/* A table's bill as printed paper: one order, or every order of the table together (the 1:00 coffee and the 1:15
   biscuit on one bill, with one subtotal). billPaperFor works out the lines; TableBillPaper (TableOrdersModal.tsx) shows
   them on screen, and printTableBill opens the same paper in a new window to print, or to save as a PDF ("Download"). */
import type { LiveOrder } from "../live-orders/useLiveOrders";

export type BillPaperRow = { name: string; qty: number; amount: number; isAddOn: boolean; isFree: boolean };
export type BillPaper = {
  date: string; time: string; billNumbers: string; kotNumbers: string; customers: string; table: number;
  rows: BillPaperRow[]; itemCount: number;
  subtotal: number; offLines: { label: string; amount: number }[];
  serviceCharge: number; cgst: number; sgst: number; total: number;
  paid: number; // already paid of the total (a table where some orders were paid on their own)
};

const isAddOnId = (id: string) => id.includes("~"); // an add-on's id is "dish~add-on"
const clock = (time: number) => new Date(time).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const sum = (orders: LiveOrder[], value: (order: LiveOrder) => number) => orders.reduce((total, order) => total + value(order), 0);
/* each number once: a table's orders share one bill number (051_one-bill-per-table.sql) */
const numbersText = (all: number[]) => { const numbers = [...new Set(all)]; return numbers.length > 3 ? `${numbers[0]} to ${numbers[numbers.length - 1]}` : numbers.join(", "); };

/* What one order's money off is called on the bill */
function offLabel(order: LiveOrder) {
  if (order.reward) return `${order.reward.name} ${order.percent}% off`;
  return `${order.usedReward ? "Loyalty" : "Offer"} ${order.percent}% off`;
}

/* The lines of the bill for these orders, oldest first. The same dish ordered twice comes on one line. A free item from a
   reward is named, with no price: older orders took its price off (freeDessertName, freeDrinkName), newer ones have it at ₹0. */
export function billPaperFor(orders: LiveOrder[]): BillPaper {
  const sorted = [...orders].sort((a, b) => a.placedAt - b.placedAt);
  const first = sorted[0], last = sorted[sorted.length - 1];
  const rows: BillPaperRow[] = [];
  for (const order of sorted) {
    const freeLeft = [{ name: order.freeDessertName, price: order.dessertOff }, { name: order.freeDrinkName, price: order.drinkOff }].filter((free) => free.name);
    for (const item of order.items) {
      const isAddOn = isAddOnId(item.id);
      let qty = item.qty;
      const oldFree = !isAddOn ? freeLeft.findIndex((free) => free.name === item.name && free.price === item.price) : -1;
      if (oldFree >= 0) { freeLeft.splice(oldFree, 1); qty -= 1; addRow(rows, item.name, 1, 0, false, true); }
      if (qty > 0) addRow(rows, isAddOn ? `+ ${item.name.replace(/ for .*/, "")}` : item.name.replace(/ \(FREE\)$/, ""), qty, item.price * qty, isAddOn, item.price === 0 && !isAddOn);
    }
  }
  const offs = new Map<string, number>();
  for (const order of sorted) if (order.discount > 0) offs.set(offLabel(order), (offs.get(offLabel(order)) ?? 0) + order.discount);
  const placed = new Date(first.placedAt);
  return {
    date: placed.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }).replace(/ /g, "-"),
    time: first === last ? clock(first.placedAt) : `${clock(first.placedAt)} to ${clock(last.placedAt)}`,
    billNumbers: numbersText(sorted.map((order) => order.number)),
    kotNumbers: numbersText(sorted.map((order) => order.kotNumber)),
    customers: [...new Set(sorted.map((order) => order.customerName))].join(", "),
    table: first.table,
    rows,
    itemCount: rows.filter((row) => !row.isAddOn).reduce((count, row) => count + row.qty, 0),
    subtotal: sum(sorted, (order) => order.subtotal - order.dessertOff - order.drinkOff),
    offLines: [...offs].map(([label, amount]) => ({ label, amount })),
    serviceCharge: sum(sorted, (order) => order.serviceCharge),
    cgst: sum(sorted, (order) => order.cgst),
    sgst: sum(sorted, (order) => order.sgst),
    total: sum(sorted, (order) => order.total),
    paid: sum(sorted.filter((order) => order.paidAt !== null), (order) => order.total),
  };
}
function addRow(rows: BillPaperRow[], name: string, qty: number, amount: number, isAddOn: boolean, isFree: boolean) {
  const same = rows.find((row) => row.name === name && row.isAddOn === isAddOn && row.isFree === isFree && (isFree || row.amount / row.qty === amount / qty));
  if (same) { same.qty += qty; same.amount += amount; } else rows.push({ name, qty, amount, isAddOn, isFree });
}

export const billAmount = (value: number) => value.toLocaleString("en-IN");

/* ---------------- Print / download ---------------- */
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const PRINT_STYLES = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: #f1ede4; font-family: "Courier New", Courier, monospace; color: #1b1b1b; }
  .bill-print-paper { width: 80mm; margin: 8mm auto; padding: 5mm 4mm 6mm; background: #fff; font-size: 11pt; line-height: 1.45; }
  .bill-print-line { border-top: 1px dashed #555; margin: 2mm 0; }
  .bill-print-line-double { border-top: 3px double #222; }
  .bill-print-heading { text-align: center; font-size: 16pt; font-weight: 700; letter-spacing: .12em; }
  .bill-print-subheading { text-align: center; letter-spacing: .2em; }
  .bill-print-row { display: flex; justify-content: space-between; gap: 3mm; }
  .bill-print-table { text-align: center; font-size: 14pt; font-weight: 700; margin: 2mm 0; }
  .bill-print-items { width: 100%; border-collapse: collapse; }
  .bill-print-items th, .bill-print-items td { padding: .4mm 0; text-align: right; vertical-align: top; font-weight: 400; }
  .bill-print-items th:first-child, .bill-print-items td:first-child { text-align: left; }
  .bill-print-items .bill-print-add-on td:first-child { padding-left: 3mm; font-size: 9.5pt; }
  .bill-print-count { font-size: 9.5pt; color: #555; margin-top: 1mm; }
  .bill-print-total { font-size: 13pt; font-weight: 700; }
  @page { size: 80mm auto; margin: 0; }
  @media print { body { background: #fff; } .bill-print-paper { margin: 0 auto; } }
`;

function billHtml(paper: BillPaper) {
  const row = (left: string, right: string, className = "bill-print-row") => `<p class="${className}"><span>${left}</span><span>${right}</span></p>`;
  const items = paper.rows.map((item) => `<tr class="${item.isAddOn ? "bill-print-add-on" : ""}"><td>${esc(item.name)}</td><td>${item.qty}</td><td>${item.isFree ? "FREE" : billAmount(item.amount)}</td></tr>`).join("");
  return `<div class="bill-print-paper">
    <div class="bill-print-line bill-print-line-double"></div><p class="bill-print-heading">TABLE</p><div class="bill-print-line bill-print-line-double"></div>
    <p class="bill-print-subheading">BILL</p>
    ${row(`Date: ${paper.date}`, `Time: ${paper.time}`)}
    ${row(`Bill No: ${esc(paper.billNumbers)}`, `KOT: #${esc(paper.kotNumbers)}`)}
    ${row(`Customer: ${esc(paper.customers)}`, "")}
    <p class="bill-print-table">${paper.table === 0 ? "Takeaway" : `Table No: T${paper.table}`}</p>
    <div class="bill-print-line"></div>
    <table class="bill-print-items"><thead><tr><th>Item</th><th>Qty</th><th>Amt</th></tr></thead><tbody>${items}</tbody></table>
    <p class="bill-print-count">Items: ${paper.itemCount}</p>
    <div class="bill-print-line"></div>
    ${row("Subtotal", billAmount(paper.subtotal))}
    ${paper.offLines.map((off) => row(esc(off.label), `-${billAmount(off.amount)}`)).join("")}
    ${paper.serviceCharge ? row("Service charge 5%", billAmount(paper.serviceCharge)) : ""}
    ${paper.cgst ? row("CGST 2.5%", billAmount(paper.cgst)) : ""}
    ${paper.sgst ? row("SGST 2.5%", billAmount(paper.sgst)) : ""}
    <div class="bill-print-line bill-print-line-double"></div>
    ${row("TOTAL", `Rs ${billAmount(paper.total)}`, "bill-print-row bill-print-total")}
    ${paper.paid > 0 && paper.paid < paper.total ? `${row("Paid already", `-${billAmount(paper.paid)}`)}${row("To pay", `Rs ${billAmount(paper.total - paper.paid)}`, "bill-print-row bill-print-total")}` : ""}
    <div class="bill-print-line bill-print-line-double"></div>
  </div>`;
}

/* Opens the bill in a new window and asks the browser to print it (there, "Save as PDF" downloads it).
   false: the browser blocked the new window. */
export function printTableBill(orders: LiveOrder[]): boolean {
  const paper = billPaperFor(orders);
  const page = window.open("", "_blank");
  if (!page) return false;
  page.document.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Bill ${esc(paper.billNumbers)} · ${paper.table === 0 ? "Takeaway" : `Table ${paper.table}`}</title>
    <style>${PRINT_STYLES}</style></head><body>${billHtml(paper)}<script>addEventListener("load", () => setTimeout(() => print(), 150));<\/script></body></html>`);
  page.document.close();
  return true;
}
