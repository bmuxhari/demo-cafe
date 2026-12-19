/* Who is logged in to the admin panel. A Supabase Auth login only opens the admin if that person
   is listed in staff_members and still active; anyone else is logged straight back out.
   Someone arriving from an invite or password email first sets their password. */
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { AuthError } from "@supabase/supabase-js";
import { adminSupabase, ADMIN_SUPABASE_NOT_SET_UP_MESSAGE, ARRIVED_TO_SET_PASSWORD } from "./adminSupabaseClient";
import type { AdminPageKey } from "../layout/AdminSidebar";

export type StaffRole = "owner" | "manager" | "cashier" | "kitchen";
// permissions: what else the owner lets this person's role do (Roles & permissions, 036_bill-service-charge.sql)
export type StaffPermission = "service-charge";
// pages: the admin pages this person may open (Roles & permissions, 024_staff-settings-refunds.sql)
export type StaffMember = { userId: string; email: string; fullName: string; role: StaffRole; pages: AdminPageKey[] | "all"; permissions: StaffPermission[] | "all" };

/* The logged-in staff member, for any admin page (App.tsx provides it) */
export const StaffMemberContext = createContext<StaffMember | null>(null);
export const useStaffMember = () => useContext(StaffMemberContext);
/* The same rule as the database (supabase/migrations/003): only owners and managers change the menu, offers and rules */
export const canChangeMenu = (staffMember: StaffMember | null) => staffMember?.role === "owner" || staffMember?.role === "manager";
/* Also the database's rule (supabase/migrations/001): customers' names and phone numbers are for owners and managers */
export const canSeeCustomers = canChangeMenu;
/* And 014_order-cancel.sql: only owners and managers cancel an order (with the reason) */
export const canCancelOrders = canChangeMenu;
/* 024: only the owner manages staff, roles and settings, and gives refunds */
export const isOwner = (staffMember: StaffMember | null) => staffMember?.role === "owner";
/* 036: the owner, and any role the owner allows, takes the service charge off a bill or puts it back */
export const canChangeServiceCharge = (staffMember: StaffMember | null) =>
  staffMember?.permissions === "all" || Boolean(staffMember?.permissions.includes("service-charge"));
/* 024: the owner, a manager or a cashier writes a complaint down */
export const canWriteComplaints = (staffMember: StaffMember | null) => Boolean(staffMember && staffMember.role !== "kitchen");

// pages only the owner opens, whatever Roles & permissions says
export const OWNER_ONLY_PAGES: AdminPageKey[] = ["staff", "roles", "settings"];
export const canOpenPage = (staffMember: StaffMember, page: AdminPageKey) =>
  staffMember.pages === "all" || (!OWNER_ONLY_PAGES.includes(page) && staffMember.pages.includes(page));

export type AdminSession =
  | { status: "checking" }                                  // reading a saved login after a reload
  | { status: "logged-out"; notice: string }                // notice: why they were turned away, if they were
  | { status: "set-password"; email: string }               // came from an invite or password email
  | { status: "logged-in"; staffMember: StaffMember };

type StaffLookup = { staffMember: StaffMember } | { problem: string; shouldLogOut: boolean };

/* The pages a role may open. Before 024 is run (no role_page_access yet) every page shows, as before. */
async function readPages(role: StaffRole): Promise<AdminPageKey[] | "all"> {
  if (role === "owner") return "all";
  const { data, error } = await adminSupabase!.from("role_page_access").select("page, can_see").eq("role", role);
  if (error || !data?.length) return "all";
  return (data as { page: AdminPageKey; can_see: boolean }[]).filter((row) => row.can_see).map((row) => row.page);
}

/* What else a role may do. Nothing until the owner allows it (or before 036 is run). */
async function readPermissions(role: StaffRole): Promise<StaffPermission[] | "all"> {
  if (role === "owner") return "all";
  const { data } = await adminSupabase!.from("role_permissions").select("permission").eq("role", role).eq("is_allowed", true);
  return ((data ?? []) as { permission: StaffPermission }[]).map((row) => row.permission);
}

async function findStaffMember(userId: string, email: string): Promise<StaffLookup> {
  const { data, error } = await adminSupabase!
    .from("staff_members")
    .select("full_name, role, is_active")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) return { problem: "We couldn't check your staff access. Please try again.", shouldLogOut: false };
  if (!data) return { problem: "This login isn't on the staff list. Ask the cafe owner to add you.", shouldLogOut: true };
  if (!data.is_active) return { problem: "Your staff login has been turned off. Please ask the cafe owner.", shouldLogOut: true };
  const role = data.role as StaffRole;
  const [pages, permissions] = await Promise.all([readPages(role), readPermissions(role)]);
  return { staffMember: { userId, email, fullName: data.full_name, role, pages, permissions } };
}

function explainLoginError(error: AuthError): string {
  if (error.code === "invalid_credentials") return "That email or password isn't right. Please check them and try again.";
  if (error.code === "email_not_confirmed") return "This email isn't confirmed yet. Open the invite email and set your password first.";
  if (error.status === 429 || error.code === "over_request_rate_limit" || error.code === "over_email_send_rate_limit") return "Too many tries. Please wait a few minutes and try again.";
  if (error.name === "AuthRetryableFetchError" || !error.status) return "We can't reach the server. Check your internet and try again.";
  if (error.code === "weak_password") return "That password is too easy to guess. Use at least 8 characters, with letters and numbers.";
  if (error.code === "same_password") return "That's your current password. Please choose a new one.";
  return "Something went wrong. Please try again.";
}

// the address without the login Supabase put in it, so a reload doesn't try to use it again
function tidyAddress() {
  if (/access_token=|type=(invite|recovery)|error_description=/.test(window.location.hash)) {
    window.history.replaceState(null, "", window.location.pathname + window.location.search + "#/");
  }
}

export function useAdminSession() {
  const [session, setSession] = useState<AdminSession>(() =>
    adminSupabase ? { status: "checking" } : { status: "logged-out", notice: "" });

  // Lets a Supabase user in only if they are active staff. Returns the problem, or null when they are in.
  const admitStaffMember = useCallback(async (userId: string, email: string): Promise<string | null> => {
    const result = await findStaffMember(userId, email);
    if ("problem" in result) {
      if (result.shouldLogOut) await adminSupabase!.auth.signOut({ scope: "local" });
      setSession({ status: "logged-out", notice: result.problem });
      return result.problem;
    }
    setSession({ status: "logged-in", staffMember: result.staffMember });
    return null;
  }, []);

  // After a reload: pick up the saved login. Later: notice logging out (here or in another tab) or an expired login.
  useEffect(() => {
    if (!adminSupabase) return;
    let isCurrent = true;
    const linkProblem = /error_description=([^&]+)/.exec(window.location.hash)?.[1];
    adminSupabase.auth.getSession().then(({ data }) => {
      if (!isCurrent) return;
      const user = data.session?.user;
      tidyAddress();
      if (user && ARRIVED_TO_SET_PASSWORD) setSession({ status: "set-password", email: user.email ?? "" });
      else if (user) void admitStaffMember(user.id, user.email ?? "");
      else setSession({ status: "logged-out", notice: linkProblem ? "That email link has run out or was already used. Ask the owner to send a new one, or use Forgot password." : "" });
    });
    const { data: { subscription } } = adminSupabase.auth.onAuthStateChange((event, changed) => {
      if (event === "SIGNED_OUT") setSession((current) => (current.status === "logged-out" ? current : { status: "logged-out", notice: "" }));
      if (event === "PASSWORD_RECOVERY") setSession({ status: "set-password", email: changed?.user.email ?? "" });
    });
    return () => { isCurrent = false; subscription.unsubscribe(); };
  }, [admitStaffMember]);

  const logIn = useCallback(async (email: string, password: string): Promise<string | null> => {
    if (!adminSupabase) return ADMIN_SUPABASE_NOT_SET_UP_MESSAGE;
    setSession({ status: "logged-out", notice: "" });
    const { data, error } = await adminSupabase.auth.signInWithPassword({ email, password });
    if (error) return explainLoginError(error);
    return admitStaffMember(data.user.id, data.user.email ?? email);
  }, [admitStaffMember]);

  // the new password from the invite or password email; then into the admin
  const setPassword = useCallback(async (password: string): Promise<string | null> => {
    if (!adminSupabase) return ADMIN_SUPABASE_NOT_SET_UP_MESSAGE;
    const { data, error } = await adminSupabase.auth.updateUser({ password });
    if (error) return explainLoginError(error);
    return admitStaffMember(data.user.id, data.user.email ?? "");
  }, [admitStaffMember]);

  // "Forgot password?": Supabase emails a link back to this admin page to set a new one
  const sendPasswordEmail = useCallback(async (email: string): Promise<string | null> => {
    if (!adminSupabase) return ADMIN_SUPABASE_NOT_SET_UP_MESSAGE;
    const { error } = await adminSupabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}${window.location.pathname}` });
    return error ? explainLoginError(error) : null;
  }, []);

  const logOut = useCallback(async () => {
    if (adminSupabase) await adminSupabase.auth.signOut({ scope: "local" });
    setSession({ status: "logged-out", notice: "" });
  }, []);

  return { session, logIn, logOut, setPassword, sendPasswordEmail };
}
