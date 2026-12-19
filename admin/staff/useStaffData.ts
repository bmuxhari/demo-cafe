/* Real staff for the Staff page. The list, invites, password emails and removing someone go through the ordering
   server (server/api.js, /api/staff…), because logins can only be made with the secret key; the server checks
   that the person asking is the owner. Name, phone, role and access are saved straight to staff_members, where the
   database lets only the owner change them and always keeps one active owner (024_staff-settings-refunds.sql). */
import { adminSave, AdminRequestError, needAdminSupabase } from "../supabase/adminSupabaseRequests";
import type { StaffRole } from "../supabase/useAdminSession";

export type { StaffRole };
export type StaffPerson = {
  userId: string; fullName: string; email: string; phone: string; role: StaffRole;
  isActive: boolean; lastLogin: number | null; invitePending: boolean;
};

export const STAFF_ROLES: { key: StaffRole; label: string; description: string }[] = [
  { key: "owner", label: "Owner", description: "Everything: staff, roles, settings, refunds, prices and reports." },
  { key: "manager", label: "Manager", description: "Runs the café day to day: menu, offers, customers, cancelling orders." },
  { key: "cashier", label: "Cashier / Waiter", description: "Takes orders to tables, marks bills paid, writes down complaints." },
  { key: "kitchen", label: "Kitchen", description: "Sees new orders and marks them preparing and ready." },
];
export const roleLabel = (role: StaffRole) => STAFF_ROLES.find((option) => option.key === role)?.label ?? role;

const NOT_ON_SERVER = "The staff list needs the latest server. Publish the site again (Vercel), then reload this page.";

/* asks the ordering server, with this admin's own Supabase login */
async function askServer<Answer>(path: string, body?: unknown): Promise<Answer> {
  const { data } = await needAdminSupabase().auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new AdminRequestError("Please log in again.");
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new AdminRequestError("We can't reach the server. Check your internet and try again.");
  }
  const answer = await response.json().catch(() => ({}));
  if (response.status === 404 && !answer.error?.includes("isn't there")) throw new AdminRequestError(NOT_ON_SERVER);
  if (!response.ok) throw new AdminRequestError(answer.error || "That didn't work. Please try again.");
  return answer as Answer;
}

type ServerPerson = Omit<StaffPerson, "lastLogin"> & { lastLogin: string | null };
export async function readStaff(): Promise<StaffPerson[]> {
  const { staff } = await askServer<{ staff: ServerPerson[] }>("staff");
  return staff.map((person) => ({ ...person, lastLogin: person.lastLogin ? Date.parse(person.lastLogin) : null }));
}

/* Adds them to the staff list and Supabase emails them a link to set their password.
   invited: false when they already had a login (e.g. removed earlier): they use their old password. */
export function inviteStaff(person: { fullName: string; email: string; phone: string; role: StaffRole }) {
  return askServer<{ ok: true; invited: boolean }>("staff-invite", person);
}
export const sendPasswordEmail = (userId: string) => askServer<{ ok: true }>("staff-password-email", { userId });
export const removeStaff = (userId: string) => askServer<{ ok: true }>("staff-remove", { userId });

const STAFF_PROBLEMS = { P0001: "The café needs at least one owner who can log in." };
export async function updateStaff(userId: string, change: { fullName?: string; phone?: string; role?: StaffRole; isActive?: boolean }) {
  const row: Record<string, unknown> = {};
  if (change.fullName !== undefined) row.full_name = change.fullName;
  if (change.phone !== undefined) row.phone = change.phone || null;
  if (change.role !== undefined) row.role = change.role;
  if (change.isActive !== undefined) row.is_active = change.isActive;
  await adminSave(needAdminSupabase().from("staff_members").update(row).eq("user_id", userId).select("user_id"), { mustChangeRows: true, messages: STAFF_PROBLEMS });
}
