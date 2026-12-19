/* Real data for Settings > Kitchen printers (kot_printers and cafe_settings.kot_printing_on, 035_kot-printers.sql).
   The browser can't reach a printer itself: the print helper in the café prints, and writes here how each printer is doing.
   Only the owner changes the printers; the database checks that too. */
import { AdminRequestError, adminRead, adminSave, explainSupabaseError, needAdminSupabase } from "../supabase/adminSupabaseRequests";

export type PaperWidth = 58 | 80;
/* what comes out of it: the beverages (BOT), the food (KOT) or the whole order (038_bot-and-kot-printers.sql) */
export type PrinterPrints = "all" | "drinks" | "food";
export const PRINTS_LABELS: Record<PrinterPrints, string> = { drinks: "Beverages (BOT)", food: "Food (KOT)", all: "Everything" };
export type PrinterDetails = { name: string; ip: string; port: number; paperWidth: PaperWidth; prints: PrinterPrints };
export type KotPrinter = PrinterDetails & {
  id: string; isOn: boolean; lastPrintedAt: number | null; problem: string; isTesting: boolean;
};
/* the print key of the print helper on the café computer (kaapi-kot.exe, 048_print-helper-key.sql). null: 048 hasn't been run */
export type PrintKeyStatus = { hasKey: boolean; madeAt: number | null; lastSeenAt: number | null } | null;
export type KotPrintersData = { isPrintingOn: boolean; isHelperRunning: boolean; printers: KotPrinter[]; printKey: PrintKeyStatus };

type PrinterRow = {
  id: string; name: string; ip: string; port: number; paper_width: PaperWidth; prints?: PrinterPrints; is_on: boolean;
  last_printed_at: string | null; problem: string | null; test_requested_at: string | null;
};

export async function readKotPrinters(): Promise<KotPrintersData> {
  const supabase = needAdminSupabase();
  const { data, error } = await supabase.from("kot_printers").select("*").order("created_at");
  if (error) throw new AdminRequestError(/kot_printers/.test(error.message) ? "Run supabase/migrations/035_kot-printers.sql in the Supabase SQL Editor first." : explainSupabaseError(error));
  const [settings, isHelperRunning, keyAnswer] = await Promise.all([
    adminRead(supabase.from("cafe_settings").select("kot_printing_on").maybeSingle()),
    adminRead(supabase.rpc("kot_helper_is_running")),
    supabase.rpc("print_helper_key_status"), // an error: 048 hasn't been run yet
  ]);
  const key = keyAnswer.error ? null : (keyAnswer.data as { has_key: boolean; made_at: string | null; last_seen_at: string | null } | null);
  return {
    isPrintingOn: (settings as { kot_printing_on: boolean } | null)?.kot_printing_on !== false,
    isHelperRunning: isHelperRunning === true,
    printKey: key ? { hasKey: key.has_key, madeAt: key.made_at ? Date.parse(key.made_at) : null, lastSeenAt: key.last_seen_at ? Date.parse(key.last_seen_at) : null } : null,
    printers: (data as PrinterRow[]).map((row) => ({
      id: row.id, name: row.name, ip: row.ip, port: row.port, paperWidth: row.paper_width, prints: row.prints ?? "all", isOn: row.is_on,
      lastPrintedAt: row.last_printed_at ? Date.parse(row.last_printed_at) : null, problem: row.problem ?? "", isTesting: Boolean(row.test_requested_at),
    })),
  };
}

const PROBLEMS = { "23505": "Another printer already has this IP address and port.", PGRST204: "Run supabase/migrations/038_bot-and-kot-printers.sql in the Supabase SQL Editor first." };
const toRow = (printer: PrinterDetails) => ({ name: printer.name, ip: printer.ip, port: printer.port, paper_width: printer.paperWidth, prints: printer.prints });
const printers = () => needAdminSupabase().from("kot_printers");

export const addPrinter = (printer: PrinterDetails) => adminSave(printers().insert(toRow(printer)).select("id"), { mustChangeRows: true, messages: PROBLEMS });
export const updatePrinter = (id: string, printer: PrinterDetails) => adminSave(printers().update(toRow(printer)).eq("id", id).select("id"), { mustChangeRows: true, messages: PROBLEMS });
export const switchPrinter = (id: string, isOn: boolean) => adminSave(printers().update({ is_on: isOn }).eq("id", id).select("id"), { mustChangeRows: true });
export const removePrinter = (id: string) => adminSave(printers().delete().eq("id", id).select("id"), { mustChangeRows: true });
export const testPrinter = (id: string) => adminSave(needAdminSupabase().rpc("request_kot_test", { p_printer_id: id }));
/* a new print key (the old one stops at once): shown once, only its hash is kept. Owner only, checked by the database too */
export async function makePrintKey(): Promise<string> {
  const key = await adminSave(needAdminSupabase().rpc("make_print_helper_key"));
  if (typeof key !== "string" || !key.startsWith("kpk_")) throw new AdminRequestError("The print key wasn't made. Please try again.");
  return key;
}
export const turnOffPrintKey = () => adminSave(needAdminSupabase().rpc("turn_off_print_helper_key"));
export const switchKotPrinting = (isOn: boolean) =>
  adminSave(needAdminSupabase().from("cafe_settings").update({ kot_printing_on: isOn }).eq("id", true).select("id"), { mustChangeRows: true });

/* an address inside the café's own network: the same rule as the database */
export function isPrinterIp(ip: string) {
  const parts = ip.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^(0|[1-9]\d{0,2})$/.test(part) || Number(part) > 255)) return false;
  const [first, second] = parts.map(Number);
  return first === 10 || (first === 192 && second === 168) || (first === 172 && second >= 16 && second <= 31);
}
