/* Real data for Settings: the café's name, phone, address and map link (cafe_settings, shown on the customer site),
   the offers printed on the table QR stickers (026_qr-sticker-note.sql) and the kitchen screen PIN, which is saved
   as a hash only the server can read (024_staff-settings-refunds.sql). Only the owner saves them; the database checks that too. */
import { AdminRequestError, explainSupabaseError, needAdminSupabase } from "../supabase/adminSupabaseRequests";
import { DEFAULT_STICKER_NOTE } from "../tables/tableStickerNote";

export type CafeDetails = { cafeName: string; phone: string; address: string; mapsLink: string };
export type SettingsData = CafeDetails & {
  gstNumber: string;            // printed at the top of every bill; "" = not added yet
  tableCount: number;
  stickerNote: string;          // "" when the owner wants no offers on the stickers
  canSaveStickerNote: boolean;  // false until 026_qr-sticker-note.sql has been run
};

const NOT_SET_UP = "Settings aren't set up yet. Run supabase/migrations/024_staff-settings-refunds.sql in the Supabase SQL Editor.";
const NOTE_NOT_SET_UP = "The QR sticker text can't be saved yet. Run supabase/migrations/026_qr-sticker-note.sql in the Supabase SQL Editor.";
const PROBLEMS: Record<string, string> = {
  not_allowed: "Only the owner can change these.",
  bad_gst: "Check the GST number: it has 15 letters and numbers.",
  bad_pin: "Use 4 to 6 numbers for the PIN.",
  note_too_long: "Keep the sticker text under 1,200 letters.",
};

type SettingsRow = { cafe_name?: string | null; cafe_phone?: string | null; cafe_address?: string | null; maps_link?: string | null; table_count: number; sticker_note?: string | null; gst_number?: string | null };

export async function readSettings(): Promise<SettingsData> {
  // every column, so a migration not run yet (026) doesn't stop the rest from showing
  const { data, error } = await needAdminSupabase().from("cafe_settings").select("*").maybeSingle();
  if (error) throw new AdminRequestError(explainSupabaseError(error));
  const row = data as SettingsRow | null;
  if (!row) throw new AdminRequestError("The café's settings are missing. Run npm run supabase:seed-menu.");
  if (!("cafe_name" in row)) throw new AdminRequestError(NOT_SET_UP);
  const canSaveStickerNote = "sticker_note" in row;
  return {
    cafeName: row.cafe_name ?? "", phone: row.cafe_phone ?? "", address: row.cafe_address ?? "", mapsLink: row.maps_link ?? "", tableCount: row.table_count, gstNumber: row.gst_number ?? "",
    stickerNote: canSaveStickerNote ? row.sticker_note ?? "" : DEFAULT_STICKER_NOTE, canSaveStickerNote,
  };
}

async function callFunction(name: string, args: Record<string, unknown>, notSetUp = NOT_SET_UP) {
  const { error } = await needAdminSupabase().rpc(name, args);
  if (!error) return;
  const known = Object.keys(PROBLEMS).find((code) => error.message === code);
  if (known) throw new AdminRequestError(PROBLEMS[known]);
  if (error.code === "PGRST202") throw new AdminRequestError(notSetUp);
  throw new AdminRequestError(explainSupabaseError(error));
}

export const saveCafeDetails = (details: CafeDetails) =>
  callFunction("save_cafe_details", { p_name: details.cafeName, p_phone: details.phone, p_address: details.address, p_maps_link: details.mapsLink });
export const saveStickerNote = (note: string) => callFunction("save_sticker_note", { p_note: note.trim() }, NOTE_NOT_SET_UP);
export const saveGstNumber = (gstNumber: string) =>
  callFunction("save_gst_number", { p_gst: gstNumber }, "The GST number can't be saved yet. Run supabase/migrations/033_gst-and-daily-bills.sql in the Supabase SQL Editor.");
export const saveKitchenPin = (pin: string) => callFunction("set_kitchen_pin", { p_pin: pin });
