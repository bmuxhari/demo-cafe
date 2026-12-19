/* Real data for Roles & permissions: which admin pages each role can open (role_page_access,
   024_staff-settings-refunds.sql). Everyone on the staff can read it; only the owner can change it.
   Also the special permissions the owner can allow a role (role_permissions, 036_bill-service-charge.sql).
   What else each role can CHANGE is set by the database's own rules, so it is shown, not edited, here. */
import { adminRead, adminSave, AdminRequestError, needAdminSupabase } from "../supabase/adminSupabaseRequests";
import type { AdminPageKey } from "../layout/AdminSidebar";
import type { StaffPermission } from "../supabase/useAdminSession";

export type ListedRole = "manager" | "cashier" | "kitchen";
export const LISTED_ROLES: { key: ListedRole; label: string }[] = [
  { key: "manager", label: "Manager" }, { key: "cashier", label: "Cashier / Waiter" }, { key: "kitchen", label: "Kitchen" },
];
export type PageAccess = Record<ListedRole, Partial<Record<AdminPageKey, boolean>>>;
export const PERMISSIONS: { key: StaffPermission; label: string; note: string }[] = [
  { key: "service-charge", label: "Service charge on a bill", note: "Remove it or add it back in Payments, until the bill is paid" },
];
export type RolePermissions = Record<ListedRole, Partial<Record<StaffPermission, boolean>>>;
// permissions: null until 036 is run
export type RolesData = { access: PageAccess; permissions: RolePermissions | null; peopleInRole: Record<string, number> };

const NOT_SET_UP = "Roles & permissions isn't set up yet. Run supabase/migrations/024_staff-settings-refunds.sql in the Supabase SQL Editor.";

export async function readRoles(): Promise<RolesData> {
  const supabase = needAdminSupabase();
  const [rows, allowed, staff] = await Promise.all([
    supabase.from("role_page_access").select("role, page, can_see"),
    supabase.from("role_permissions").select("role, permission, is_allowed"),
    adminRead(supabase.from("staff_members").select("role, is_active")),
  ]);
  if (rows.error) throw new AdminRequestError(/role_page_access/.test(rows.error.message) ? NOT_SET_UP : "We couldn't load the roles. Please try again.");
  const access: PageAccess = { manager: {}, cashier: {}, kitchen: {} };
  for (const row of rows.data as { role: ListedRole; page: AdminPageKey; can_see: boolean }[]) access[row.role][row.page] = row.can_see;
  const permissions: RolePermissions | null = allowed.error ? null : { manager: {}, cashier: {}, kitchen: {} };
  if (permissions) for (const row of allowed.data as { role: ListedRole; permission: StaffPermission; is_allowed: boolean }[]) permissions[row.role][row.permission] = row.is_allowed;
  const peopleInRole: Record<string, number> = {};
  for (const person of staff as { role: string; is_active: boolean }[]) if (person.is_active) peopleInRole[person.role] = (peopleInRole[person.role] ?? 0) + 1;
  return { access, permissions, peopleInRole };
}

/* Saves the changed cells only */
export async function saveRoles(
  changes: { role: ListedRole; page: AdminPageKey; canSee: boolean }[],
  permissionChanges: { role: ListedRole; permission: StaffPermission; isAllowed: boolean }[],
) {
  const supabase = needAdminSupabase();
  for (const change of permissionChanges) {
    await adminSave(
      supabase.from("role_permissions").update({ is_allowed: change.isAllowed }).eq("role", change.role).eq("permission", change.permission).select("role"),
      { mustChangeRows: true },
    );
  }
  for (const change of changes) {
    await adminSave(
      supabase.from("role_page_access").update({ can_see: change.canSee }).eq("role", change.role).eq("page", change.page).select("role"),
      { mustChangeRows: true },
    );
  }
}
