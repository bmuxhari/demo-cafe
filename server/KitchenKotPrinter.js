/* Prints kitchen tickets (KOT) on the café's LAN printers (Essae, or any ESC/POS printers).
   It prints only on a computer inside the café, on the same network as the printers: the print helper
   (npm run kot-helper, server/KitchenKotHelper.js), or npm start / npm run dev where KOT_PRINTER_IP is set.
   The live site on Vercel never prints: it can't reach a printer inside the café.

   The printers are the ones in the admin (Settings > Kitchen printers; kot_printers, 035_kot-printers.sql), read again
   every few seconds, so a change there needs no restart. Until 035 has been run, the one printer in .env is used.

   The print queue is in Supabase: an order whose kot_printed_at is empty is waiting for its ticket, and "Reprint KOT"
   puts it back (with kot_reprint, so the ticket says REPRINT). Each printer that is on prints its part of every order:
   beverages (BOT), food (KOT) or everything (KitchenKotSplit.js, 038_bot-and-kot-printers.sql). Beverages always come out
   on a BOT ticket and food on a KOT ticket, never mixed: a printer printing everything prints the two one after the other. Before
   sending one, the ticket is claimed for that printer (kot_prints), so two computers never print it twice. If the printer
   doesn't take it, the claim comes off and it prints once the printer is back; the other printers carry on meanwhile.
   Once all of them have printed it, the order gets its kot_printed_at.
   It also prints the table's final bill when the admin asks ("Print on BOT", bill_prints, 045_bill-prints.sql): on the BOT
   printer, or with none on, the one printing everything (KitchenBillTicket.js).
   db: a Supabase client to use instead of the secret key: the print helper's print key (KitchenKotKeyHelper.js,
   048_print-helper-key.sql), which can only read and write what printing needs. */
import { Socket } from "node:net";
import { getSupabase, hasSupabase } from "./supabase-client.js";
import { kitchenKotTicket, kotLineWidth } from "./KitchenKotTicket.js";
import { orderPart, partsName, partsOf, sharePrinting } from "./KitchenKotSplit.js";
import { billFor, kitchenBillTicket } from "./KitchenBillTicket.js";

const LOOK_EVERY = 4000;           // how often to check for tickets still to print
const SEND_TIMEOUT = 8000;         // a printer that hasn't answered by then is off or unreachable
const KEEP_TRYING = 12 * 3600_000; // a ticket still unprinted 12 hours after it was asked for is left
const KOT_COLUMNS = "*, order_items(id, menu_item_id, item_name, quantity)";
const BILL_FRESH = 30 * 60_000;    // a bill asked for longer ago than this, and still not printed, is left
const BILL_CLAIM = 60_000;         // a bill claimed this long ago and not printed (the computer stopped) is taken again

/* sends the bytes to host:port, the way LAN receipt printers take print jobs */
export function sendToKotPrinter(host, port, bytes) {
  return new Promise((resolve, reject) => {
    const socket = new Socket();
    socket.setTimeout(SEND_TIMEOUT);
    socket.once("timeout", () => socket.destroy(new Error("the printer didn't answer")));
    socket.once("error", reject);
    socket.once("close", (failed) => { if (!failed) resolve(); });
    socket.connect(port, host, () => socket.end(bytes));
  });
}

// a Supabase order row → what the ticket needs. The KOT number starts from 1 each day, the bill number never does
// (037_continuous-bill-numbers.sql; until it is run, both are the number of the day)
const kotOrder = (o) => ({
  billNumber: o.running_bill_number ?? o.bill_number ?? o.order_number, kotNumber: o.bill_number ?? o.order_number, table: o.table_number, name: o.customer_name, placedAt: Date.parse(o.placed_at),
  items: [...o.order_items].sort((a, b) => a.id - b.id).map((i) => ({ id: i.menu_item_id, name: i.item_name, qty: i.quantity })),
  freeDrink: o.free_drink_name ? { name: o.free_drink_name } : null, freeDessert: o.free_dessert_name ? { name: o.free_dessert_name } : null, prize: o.prize,
});

// what a printer has done (or is doing) for an order, since its ticket was last asked for
const printOf = (o, p) => o.kot_prints?.find((x) => x.printer_id === p.id && x.requested_at === o.kot_requested_at);

/* A test ticket, for "Print a test" in the admin */
const testTicket = (printer, ticket) => kitchenKotTicket({ billNumber: "TEST", kotNumber: "TEST", table: "-", name: "", placedAt: Date.now(), items: [{ id: "test", name: `${printer.name} is working`, qty: 1 }] }, ticket);

/* keepAlive: the print helper. It always prints, and the program keeps running for the printers alone */
export function createKitchenKotPrinter(env = process.env, { keepAlive = false, db: keyDb = null } = {}) {
  const envHost = String(env.KOT_PRINTER_IP || "").trim();
  if (env.VERCEL || !(keepAlive || envHost)) return { prints: false, nudge() {}, health: () => ({ ok: true }) };
  const envPrinter = envHost && { id: null, name: "Kitchen", ip: envHost, port: Number(env.KOT_PRINTER_PORT) || 9100, paper_width: env.KOT_PAPER_WIDTH === "58" ? 58 : 80 };

  const problems = new Map(); // what is wrong now, by printer ("" = Supabase or the setup); each is logged once, not every few seconds
  const fine = (key, label) => { if (problems.delete(key)) console.log(`[kaapi] ${label} is working again.`); };
  const trouble = (key, label, what, e) => {
    const msg = `${what}: ${e.message || e}`;
    if (msg !== problems.get(key)) console.error(`[kaapi] ${label} ${msg}`);
    problems.set(key, msg);
  };
  const keyOf = (p) => p.id || "env", labelOf = (p) => `KOT printer ${p.name} (${p.ip}:${p.port})`;

  /* The printers that are on. managed: they come from the admin (false: 035 hasn't been run, so the one in .env) */
  let listed = "";
  async function readPrinters(db) {
    const { data, error } = await db.from("kot_printers").select("*").eq("is_on", true).order("created_at");
    if (error && !/kot_printers/.test(error.message)) throw new Error(`can't read the printers: ${error.message}`);
    const settings = await db.from("cafe_settings").select("*").maybeSingle();
    if (settings.error) throw new Error(`can't read the settings: ${settings.error.message}`);
    const found = error ? { managed: false, on: true, printers: envPrinter ? [envPrinter] : [] }
      : { managed: true, on: settings.data?.kot_printing_on !== false, printers: data };
    const s = settings.data || {};
    found.cafe = { name: s.cafe_name, address: s.cafe_address, phone: s.cafe_phone, gstNumber: s.gst_number }; // the top of the bill
    const list = !found.on ? "KOT printing is switched off in the admin." : found.printers.length ? `KOT printers: ${found.printers.map((p) => `${p.name} ${p.ip}:${p.port}`).join(", ")}`
      : `No KOT printer is ${found.managed ? "switched on. Add one in the admin, Settings > Kitchen printers." : "set up. Run supabase/migrations/035_kot-printers.sql, then add one in the admin."}`;
    if (list !== listed) console.log(`[kaapi] ${list}`);
    listed = list;
    return found;
  }

  /* One ticket for one printer. claim: true when this computer may print it; release: it didn't print after all.
     earlier: what this printer already printed of the order, when it now has to print the rest too (the other printer was
     switched off meanwhile); covers: what it has printed once this ticket is out */
  const managedTicket = (db, printer, o, earlier, covers) => {
    const mine = (q) => q.eq("order_id", o.id).eq("printer_id", printer.id).eq("requested_at", o.kot_requested_at);
    if (earlier) return {
      claim: () => mine(db.from("kot_prints").update({ prints: covers, printed_at: null, claimed_at: new Date().toISOString() })).eq("prints", earlier.prints).not("printed_at", "is", null).select("order_id"),
      release: () => mine(db.from("kot_prints").update({ prints: earlier.prints, printed_at: earlier.printed_at })),
      done: () => mine(db.from("kot_prints").update({ printed_at: new Date().toISOString() })),
    };
    return {
      claim: () => db.from("kot_prints").upsert({ order_id: o.id, printer_id: printer.id, requested_at: o.kot_requested_at, ...("prints" in printer && { prints: covers }) }, { onConflict: "order_id,printer_id,requested_at", ignoreDuplicates: true }).select("order_id"),
      release: () => mine(db.from("kot_prints").delete()),
      done: () => mine(db.from("kot_prints").update({ printed_at: new Date().toISOString() })),
    };
  };
  const envTicket = (db, o) => ({ // before 035: the order itself is the claim
    claim: () => db.from("orders").update({ kot_printed_at: new Date().toISOString(), kot_reprint: false }).eq("id", o.id).is("kot_printed_at", null).select("id"),
    release: () => db.from("orders").update({ kot_printed_at: null, kot_reprint: o.kot_reprint }).eq("id", o.id),
    done: async () => ({}),
  });
  // how the printer is doing, for the admin
  const note = (db, printer, columns) => printer.id ? db.from("kot_printers").update(columns).eq("id", printer.id).eq("ip", printer.ip).eq("port", printer.port) : null; // not if it has just moved

  /* the menu section of every dish in these orders, to tell beverages from food */
  async function readCategories(db, orders) {
    const ids = [...new Set(orders.flatMap((o) => o.order_items.map((i) => String(i.menu_item_id).split("~")[0])))];
    const { data, error } = await db.from("menu_items").select("id, category_id").in("id", ids);
    if (error) throw new Error(`can't read the menu: ${error.message}`);
    return new Map(data.map((i) => [i.id, i.category_id]));
  }

  // parts: what this printer prints of each order (sharePrinting)
  async function printOn(db, printer, waiting, parts) {
    const key = keyOf(printer), label = labelOf(printer), ticket = { width: kotLineWidth(printer.paper_width) };
    const send = async (bytes) => {
      try { await sendToKotPrinter(printer.ip, printer.port, bytes); } catch (e) {
        trouble(key, label, "isn't taking tickets", e);
        await note(db, printer, { problem: String(e.message || e).slice(0, 200), problem_at: new Date().toISOString() });
        return false;
      }
      fine(key, label);
      await note(db, printer, { problem: null, problem_at: null, last_printed_at: new Date().toISOString() });
      return true;
    };
    if (printer.test_requested_at) {
      const { data: mine } = await db.from("kot_printers").update({ test_requested_at: null }).eq("id", printer.id).eq("test_requested_at", printer.test_requested_at).select("id");
      if (mine?.length) { if (!(await send(testTicket(printer, { ...ticket, prints: printer.prints })))) return; console.log(`[kaapi] Test printed on ${printer.name}`); }
    }
    if (!waiting.length) return;
    const { data: orders, error } = await db.from("orders").select(KOT_COLUMNS).in("id", waiting.slice(0, 10).map((o) => o.id)).is("kot_printed_at", null).order("kot_requested_at");
    if (error) return trouble("", "KOT printing", "can't read orders", error);
    const categoryOf = await readCategories(db, orders); // always: even a printer that prints both parts prints a BOT and a KOT ticket
    for (const o of orders) {
      const earlier = printOf(waiting.find((w) => w.id === o.id), printer), had = earlier ? partsOf(earlier.prints) : [];
      const now = parts.filter((part) => !had.includes(part));
      const job = printer.id ? managedTicket(db, printer, o, earlier, partsName([...had, ...now])) : envTicket(db, o);
      const claimed = await job.claim();
      if (claimed.error) return trouble("", "KOT printing", "can't mark an order printed", claimed.error);
      if (!claimed.data.length) continue; // another computer is printing it
      // one ticket for each part this printer prints: BOT with the beverages only, KOT with the food only. A printer
      // that prints both (the other one is off) prints them one after the other, each cut off on its own
      const tickets = now.map((part) => ({ part, order: orderPart(kotOrder(o), [part], categoryOf) })).filter((t) => t.order);
      if (!tickets.length) { await job.done(); continue; } // nothing for this printer, e.g. no beverages in the order
      const bytes = Buffer.concat(tickets.map((t) => kitchenKotTicket(t.order, { ...ticket, prints: t.part, reprint: o.kot_reprint })));
      if (!(await send(bytes))) { await job.release(); return; } // try again on the next look
      await job.done();
      console.log(`[kaapi] ${tickets.map((t) => (t.part === "drinks" ? "BOT" : "KOT")).join(" and ")} printed on ${printer.name}: #${o.bill_number ?? o.order_number}, table ${o.table_number}${o.kot_reprint ? " (reprint)" : ""}`);
    }
  }

  /* The final bills asked for in the admin, on the BOT printer (045_bill-prints.sql). Until 045 has been run there are
     none to print: that is checked again every 5 minutes, so running it needs no restart. */
  let billsMissingAt = 0;
  const billPrinter = (printers) => printers.find((p) => p.prints === "drinks") || printers.find((p) => !p.prints || p.prints === "all") || printers[0];
  async function printBills(db, printers, cafe) {
    if (Date.now() - billsMissingAt < 5 * 60_000) return;
    const printer = billPrinter(printers);
    if (!printer?.id) return;
    const stale = new Date(Date.now() - BILL_CLAIM).toISOString();
    const { data, error } = await db.from("bill_prints").select("*").is("printed_at", null)
      .gte("requested_at", new Date(Date.now() - BILL_FRESH).toISOString()).order("requested_at").limit(5);
    if (error) {
      if (/bill_prints/.test(error.message)) { billsMissingAt = Date.now(); return; }
      return trouble("", "Bill printing", "can't read the bills to print", error);
    }
    const waiting = data.filter((b) => !b.claimed_at || b.claimed_at < stale);
    const key = keyOf(printer), label = labelOf(printer);
    if (!waiting.length || working.has(key)) return;
    working.add(key);
    try {
      for (const b of waiting) {
        const at = new Date().toISOString();
        const claimed = await db.from("bill_prints").update({ claimed_at: at }).eq("id", b.id).is("printed_at", null)
          .or(`claimed_at.is.null,claimed_at.lt."${stale}"`).select("id");
        if (claimed.error) return trouble("", "Bill printing", "can't claim a bill", claimed.error);
        if (!claimed.data.length) continue; // another computer has it
        const rows = await db.from("orders").select("*, order_items(id, menu_item_id, item_name, unit_price, quantity)").in("id", b.order_ids);
        if (rows.error) { await db.from("bill_prints").update({ claimed_at: null }).eq("id", b.id); return trouble("", "Bill printing", "can't read the orders", rows.error); }
        const bill = billFor(rows.data);
        if (!bill) { await db.from("bill_prints").update({ printed_at: at, problem: "Its orders were cancelled: nothing to print." }).eq("id", b.id); continue; }
        try { await sendToKotPrinter(printer.ip, printer.port, kitchenBillTicket(bill, { width: kotLineWidth(printer.paper_width), cafe })); } catch (e) {
          trouble(key, label, "isn't taking the bill", e);
          await db.from("bill_prints").update({ claimed_at: null, problem: String(e.message || e).slice(0, 200) }).eq("id", b.id);
          await note(db, printer, { problem: String(e.message || e).slice(0, 200), problem_at: at });
          return; // tried again on the next look
        }
        fine(key, label);
        await db.from("bill_prints").update({ printed_at: new Date().toISOString(), printer_id: printer.id, problem: null }).eq("id", b.id);
        await note(db, printer, { problem: null, problem_at: null, last_printed_at: new Date().toISOString() });
        console.log(`[kaapi] Bill printed on ${printer.name}: table ${bill.table}, bill ${bill.billNumbers}, Rs ${bill.total}`);
      }
    } finally { working.delete(key); }
  }

  const working = new Set(); // printers busy right now: a slow one never holds up the others
  let checkedIn = 0;
  async function look() {
    if (!keyDb && !hasSupabase()) return trouble("", "KOT printing", "can't read orders", "SUPABASE_URL and SUPABASE_SECRET_KEY are missing from .env");
    const db = keyDb || getSupabase();
    // with a print key: check in first, as a wrong or turned-off key reads nothing at all (no error to tell why)
    if (keyDb && Date.now() - checkedIn > 30_000) {
      const { error } = await db.rpc("note_print_helper");
      if (error) return trouble("", "KOT printing", "can't start", /not_allowed/.test(error.message) ? "the print key is wrong or has been turned off. Make a new one in the admin (Settings > Kitchen printers > Print key) and put it in kaapi-kot.env."
        : /note_print_helper/.test(error.message) ? "the print key isn't set up yet. Run supabase/migrations/048_print-helper-key.sql in the Supabase SQL Editor." : error.message);
      checkedIn = Date.now();
    }
    const { managed, on, printers, cafe } = await readPrinters(db);
    if (!keyDb && managed && Date.now() - checkedIn > 30_000) {
      const { error } = await db.rpc("note_kot_helper");
      if (error) console.error("[kaapi] KOT printing can't check in:", error.message); else checkedIn = Date.now();
    }
    for (const key of problems.keys()) if (key && !printers.some((p) => keyOf(p) === key)) problems.delete(key); // switched off or removed
    const { data: waiting, error } = !on ? { data: [] } : await db.from("orders").select("id, kot_requested_at" + (managed ? ", kot_prints(*)" : ""))
      .not("placed_at", "is", null).is("kot_printed_at", null)
      .gte("kot_requested_at", new Date(Date.now() - KEEP_TRYING).toISOString())
      .order("kot_requested_at", { ascending: true }).limit(300);
    if (error) throw new Error(`can't read orders: ${error.message}`);
    fine("", "KOT printing");
    const share = sharePrinting(printers);
    const hasAll = (o, p) => { const print = printOf(o, p); return Boolean(print) && share.get(p.id).every((part) => partsOf(print.prints).includes(part)); };
    if (managed && printers.length) for (const o of waiting.filter((o) => printers.every((p) => hasAll(o, p) && printOf(o, p).printed_at))) { // printed everywhere
      await db.from("orders").update({ kot_printed_at: new Date().toISOString(), kot_reprint: false }).eq("id", o.id).eq("kot_requested_at", o.kot_requested_at);
    }
    if (managed && on && printers.length) await printBills(db, printers, cafe).catch((e) => trouble("", "Bill printing", "failed", e));
    for (const printer of printers) {
      const key = keyOf(printer), todo = waiting.filter((o) => { const print = printOf(o, printer); return !print || (print.printed_at && !hasAll(o, printer)); }), test = printer.test_requested_at;
      if (working.has(key) || !(todo.length || test) || (!on && !test)) continue;
      working.add(key);
      printOn(db, printer, todo, share.get(printer.id)).catch((e) => trouble(key, labelOf(printer), "failed", e)).finally(() => { working.delete(key); if (!problems.has(key)) nudge(); });
    }
  }

  // looks for tickets now; a look already running looks again when it ends, so no ticket waits for the next round
  let busy = false, again = false;
  function nudge() {
    if (busy) { again = true; return; }
    busy = true;
    (async () => {
      do { again = false; await look().catch((e) => trouble("", "KOT printing", "has a problem", e)); } while (again);
    })().finally(() => { busy = false; });
  }
  const timer = setInterval(nudge, LOOK_EVERY);
  if (!keepAlive) timer.unref();
  nudge();

  return { prints: true, nudge, health: () => ({ ok: !problems.size }) };
}
