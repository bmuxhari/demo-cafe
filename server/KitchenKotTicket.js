/* The kitchen ticket (KOT) for one order, as ESC/POS printer commands.
   ESC/POS is the language of thermal receipt printers, Essae's included.
   No prices: the kitchen only needs what to make and where it goes. Add-ons print in brackets beside their dish. */

const ESC = 0x1b, GS = 0x1d;
const INIT = [ESC, 0x40];                       // reset the printer
const LEFT = [ESC, 0x61, 0], CENTRE = [ESC, 0x61, 1];
const BOLD_ON = [ESC, 0x45, 1], BOLD_OFF = [ESC, 0x45, 0];
const NORMAL = [GS, 0x21, 0x00], TALL = [GS, 0x21, 0x01]; // normal, double height
const CUT = [GS, 0x56, 0x42, 0x00];             // feed the paper up to the cutter and cut

// the printer only knows plain letters: "Café" becomes "Cafe", anything else becomes "?"
export const plain = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/[^\x20-\x7e]/g, "?");

// a long line broken into lines of "width" letters, later lines indented by "indent" spaces
export function wrap(text, width, indent = 0) {
  const lines = [];
  let line = "";
  for (const word of plain(text).split(/\s+/).filter(Boolean)) {
    const room = width - (lines.length ? indent : 0);
    if (line && (line + " " + word).length > room) { lines.push(line); line = ""; }
    line = line ? line + " " + word : word;
    while (line.length > room) { lines.push(line.slice(0, room)); line = line.slice(room); }
  }
  if (line) lines.push(line);
  return lines.map((l, i) => (i ? " ".repeat(indent) + l : l));
}

/* The letters on one line. 80 mm paper takes 42 on the café's printer (a longer line runs on to the next one); 58 mm takes 32. */
export const kotLineWidth = (paperWidth) => (paperWidth === 58 ? 32 : 42);

/* order: { billNumber, kotNumber, table, name, placedAt (ms), items: [{ id, name, qty }], freeDrink: { name } | null, freeDessert: { name } | null, prize }
   prints: "drinks" makes it a beverage ticket (BOT), anything else a kitchen ticket (KOT). width: letters on one line (kotLineWidth). Double-height text keeps the same width. */
export function kitchenKotTicket(order, { width = kotLineWidth(80), reprint = false, prints = "all" } = {}) {
  const title = prints === "drinks" ? "BOT" : "KOT";
  const out = [];
  const add = (...cmds) => cmds.forEach((c) => out.push(...c));
  const text = (s) => out.push(...Buffer.from(plain(s) + "\n", "ascii"));
  const rule = (ch = "-") => text(ch.repeat(width));
  const right = (s) => text(s.padStart(width));
  // one text at each end of the line; when they don't fit together, the right one goes on the next line
  const pair = (left, end) => {
    if (left.length + 1 + end.length <= width) return text(left + end.padStart(width - left.length));
    text(left);
    wrap(end, width).forEach(right);
  };

  const when = new Date(order.placedAt || Date.now());
  const part = (options) => when.toLocaleDateString("en-US", { timeZone: "Asia/Kolkata", ...options });
  const date = `${part({ day: "2-digit" })}-${part({ month: "short" })}-${part({ year: "numeric" })}`; // 16-Dec-2026
  const time = when.toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });
  const name = plain(order.name).trim();

  add(INIT, LEFT); rule("=");
  add(TALL, BOLD_ON); pair(order.table === 0 ? "TAKEAWAY" : `Table No: ${order.table}`, name ? `Name: ${name}` : ""); add(NORMAL, BOLD_OFF);
  rule("=");
  add(CENTRE); text(reprint ? `${title} (REPRINT)` : title); add(LEFT);
  pair(`Date: ${date}`, `Time: ${time}`);
  pair(`Bill No: ${order.billNumber}`, `${title.toLowerCase()}: #${order.kotNumber}`);
  rule();

  // each dish with its add-ons ("<dish id>~<add-on id>") in brackets; an add-on whose dish isn't here prints on its own
  const dishes = order.items.filter((i) => !String(i.id).includes("~"));
  const addOns = order.items.filter((i) => String(i.id).includes("~"));
  const used = new Set();
  // the quantity is on the right of the first line; a long name carries on below it
  const line = (label, qty) => {
    const q = String(qty), [first, ...more] = wrap(label, width - q.length - 2, 2);
    text(first + q.padStart(width - first.length));
    more.forEach(text);
  };
  add(TALL, BOLD_ON);
  for (const d of dishes) {
    const extras = addOns.filter((a) => !used.has(a) && String(a.id).split("~")[0] === String(d.id)).map((a) => {
      used.add(a);
      const extra = String(a.name).replace(/ for .*/, "");
      return a.qty === d.qty ? extra : `${a.qty} x ${extra}`; // not on every one of them: say on how many
    });
    line(d.name + (extras.length ? ` (${extras.join(", ")})` : ""), d.qty);
  }
  for (const a of addOns.filter((x) => !used.has(x))) line(a.name, a.qty);
  add(NORMAL, BOLD_OFF);

  if (order.items.length && (order.freeDessert || order.freeDrink || order.prize)) rule();
  if (order.freeDessert) wrap(`FREE DESSERT (stars): ${order.freeDessert.name}`, width, 2).forEach(text);
  if (order.freeDrink) wrap(`FREE DRINK (stars): ${order.freeDrink.name}`, width, 2).forEach(text);
  if (order.prize) wrap(`WHEEL TREAT: ${order.prize}`, width, 2).forEach(text);
  text(""); text(""); text("");
  add(CUT);
  return Buffer.from(out);
}
