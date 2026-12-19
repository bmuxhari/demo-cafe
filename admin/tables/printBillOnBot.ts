/* "Print on BOT" (only when staff press it, before or after paying): the table's bill on the BOT printer in the café. The browser can't reach the printer, so this
   asks for it (request_bill_print, 045_bill-prints.sql) and the print helper on the café computer prints it within a
   few seconds (server/KitchenKotPrinter.js, KitchenBillTicket.js). Returns the message for the toast. */
import { explainSupabaseError, needAdminSupabase } from "../supabase/adminSupabaseRequests";

const NOT_SET_UP = "Printing bills on the BOT printer isn't set up yet. Run supabase/migrations/045_bill-prints.sql in the Supabase SQL Editor.";
const HINTS: Record<string, string> = {
  not_allowed: "Only staff can print bills.",
  order_not_found: "An order was cancelled or isn't there any more. Open the table again.",
  one_table_only: "A bill is for one table.",
};

export async function printBillOnBot(orderIds: string[]): Promise<{ text: string; isError?: boolean }> {
  const supabase = needAdminSupabase();
  const { error } = await supabase.rpc("request_bill_print", { p_order_ids: orderIds });
  if (error) {
    if (error.code === "PGRST202" || /request_bill_print|bill_prints/.test(error.message)) return { text: NOT_SET_UP, isError: true };
    const known = Object.keys(HINTS).find((key) => error.message.includes(key));
    return { text: known ? HINTS[known] : explainSupabaseError(error), isError: true };
  }
  const { data: isRunning } = await supabase.rpc("kot_helper_is_running");
  return isRunning === true
    ? { text: "The bill will print on the BOT printer in a few seconds" }
    : { text: "Bill sent, but the print helper on the café computer isn't running. Check the café computer is on (Kaapi KOT starts with it). If it starts within 30 minutes, the bill prints.", isError: true };
}
