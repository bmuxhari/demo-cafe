/* Roles & permissions: for each admin page, whether a Manager, a Cashier / Waiter and the Kitchen can open it
   (saved in Supabase, and their menu only shows those pages). The owner opens everything, and Staff, Roles and
   Settings are for the owner only. Below that, special permissions the owner can allow a role (the service charge on a bill).
   What else each role can change is set by the database and listed on the right. */
import { useState } from "react";
import { Lock, RotateCcw, Save } from "lucide-react";
import { SectionCard } from "../components/SectionCard";
import { DataTable } from "../components/DataTable";
import { AdminButton } from "../components/AdminButton";
import { useAdminToast } from "../components/useAdminToast";
import { PageHeaderActions } from "../layout/PageHeaderActions";
import { ADMIN_PAGES, type AdminPageKey } from "../layout/AdminSidebar";
import { problemMessage } from "../supabase/adminSupabaseRequests";
import { OWNER_ONLY_PAGES, isOwner, useStaffMember } from "../supabase/useAdminSession";
import { useSupabaseData } from "../supabase/useSupabaseData";
import { LISTED_ROLES, PERMISSIONS, readRoles, saveRoles, type ListedRole, type PageAccess, type RolePermissions, type RolesData } from "./useRolesData";
import styles from "./RolesPage.module.css";

// What each role can change: the database's own rules (supabase/migrations 001, 003, 013, 014, 024)
const WHAT_EACH_ROLE_CHANGES: { role: string; can: string[] }[] = [
  { role: "Owner", can: ["Everything below", "Staff, roles and settings", "Refunds and closing complaints", "The service charge on an unpaid bill", "The kitchen PIN"] },
  { role: "Manager", can: ["Menu, prices and add-ons", "Offers and rewards", "Cancelling an unpaid order", "Customers' names and phone numbers"] },
  { role: "Cashier / Waiter", can: ["Moving orders along", "Marking bills paid", "Writing complaints down"] },
  { role: "Kitchen", can: ["Moving orders along"] },
];

export function RolesPage() {
  const { state, reload } = useSupabaseData(readRoles);
  if (state.status === "loading") return <p className={styles["roles-status-message"]} role="status">Loading roles…</p>;
  if (state.status === "problem") {
    return (
      <div className={styles["roles-status-message"]} role="alert">
        <p>We couldn't load the roles. {state.message}</p>
        <AdminButton variant="secondary" onClick={() => void reload()}>Try again</AdminButton>
      </div>
    );
  }
  return <RolesBoard data={state.data} reload={reload} />;
}

function RolesBoard({ data, reload }: { data: RolesData; reload: () => Promise<void> }) {
  const canEdit = isOwner(useStaffMember());
  const [draft, setDraft] = useState<PageAccess>(data.access);
  const [draftPermissions, setDraftPermissions] = useState<RolePermissions | null>(data.permissions);
  const [isSaving, setIsSaving] = useState(false);
  const { toast, showToast } = useAdminToast();
  const pageChanges = LISTED_ROLES.flatMap(({ key: role }) => ADMIN_PAGES
    .filter((page) => !OWNER_ONLY_PAGES.includes(page.key) && draft[role][page.key] !== data.access[role][page.key])
    .map((page) => ({ role, page: page.key, canSee: Boolean(draft[role][page.key]) })));
  const permissionChanges = LISTED_ROLES.flatMap(({ key: role }) => PERMISSIONS
    .filter(({ key }) => draftPermissions?.[role][key] !== data.permissions?.[role][key])
    .map(({ key }) => ({ role, permission: key, isAllowed: Boolean(draftPermissions?.[role][key]) })));
  const changes = [...pageChanges, ...permissionChanges];
  const people = (role: string) => data.peopleInRole[role] ?? 0;

  async function save() {
    setIsSaving(true);
    try {
      await saveRoles(pageChanges, permissionChanges);
      showToast(`${changes.length} ${changes.length === 1 ? "change" : "changes"} saved. Staff see them the next time they open the admin.`);
    } catch (problem) {
      showToast(problemMessage(problem), "error");
    } finally {
      setIsSaving(false);
      await reload();
    }
  }

  const accessSelect = (role: ListedRole, roleName: string) => (page: (typeof ADMIN_PAGES)[number]) => {
    if (OWNER_ONLY_PAGES.includes(page.key)) return <span className={styles["owner-only-cell"]}><Lock aria-hidden="true" strokeWidth={1.8} />Owner only</span>;
    const value = draft[role][page.key] ? "open" : "hidden";
    const isChanged = draft[role][page.key] !== data.access[role][page.key];
    return (
      <label className={styles["access-select-label"]}>
        <span className="admin-visually-hidden">{roleName} on {page.label}</span>
        <select
          className={`${styles["access-select"]} ${styles[`access-select-${value}`]} ${isChanged ? styles["access-select-changed"] : ""}`}
          value={value}
          disabled={!canEdit}
          onChange={(event) => setDraft({ ...draft, [role]: { ...draft[role], [page.key as AdminPageKey]: event.target.value === "open" } })}
        >
          <option value="open">Can open</option>
          <option value="hidden">Hidden</option>
        </select>
      </label>
    );
  };

  const permissionSelect = (role: ListedRole, roleName: string) => ({ key, label }: (typeof PERMISSIONS)[number]) => {
    if (!draftPermissions) return null;
    const isAllowed = Boolean(draftPermissions[role][key]);
    const isChanged = draftPermissions[role][key] !== data.permissions?.[role][key];
    return (
      <label className={styles["access-select-label"]}>
        <span className="admin-visually-hidden">{roleName}: {label}</span>
        <select
          className={`${styles["access-select"]} ${styles[`access-select-${isAllowed ? "open" : "hidden"}`]} ${isChanged ? styles["access-select-changed"] : ""}`}
          value={isAllowed ? "allowed" : "not-allowed"}
          disabled={!canEdit}
          onChange={(event) => setDraftPermissions({ ...draftPermissions, [role]: { ...draftPermissions[role], [key]: event.target.value === "allowed" } })}
        >
          <option value="allowed">Allowed</option>
          <option value="not-allowed">Not allowed</option>
        </select>
      </label>
    );
  };

  return (
    <>
      {canEdit && (
        <PageHeaderActions>
          {changes.length > 0 && <AdminButton variant="secondary" Icon={RotateCcw} onClick={() => { setDraft(data.access); setDraftPermissions(data.permissions); }}>Undo</AdminButton>}
          <AdminButton Icon={Save} disabled={changes.length === 0 || isSaving} onClick={() => void save()}>
            {isSaving ? "Saving…" : changes.length ? `Save ${changes.length} ${changes.length === 1 ? "change" : "changes"}` : "Saved"}
          </AdminButton>
        </PageHeaderActions>
      )}

      <div className={styles["roles-layout"]}>
        <div className={styles["roles-cards"]}>
        <SectionCard
          title="Which pages each role can open"
          subtitle={`Owner: ${people("owner")} · Manager: ${people("manager")} · Cashier / Waiter: ${people("cashier")} · Kitchen: ${people("kitchen")} people${canEdit ? "" : " · Only the owner can change this."}`}
        >
          <DataTable
            caption="Which admin pages each role can open"
            rows={[...ADMIN_PAGES]}
            rowKey={(page) => page.key}
            emptyMessage="No pages."
            columns={[
              { key: "page", header: "Page", isMainColumn: true, render: (page) => <span className={styles["page-cell"]}><page.Icon aria-hidden="true" strokeWidth={1.8} /><b>{page.label}</b></span> },
              { key: "owner", header: "Owner", render: () => <span className={styles["owner-full-access"]}><Lock aria-hidden="true" strokeWidth={1.8} />Full access</span> },
              ...LISTED_ROLES.map(({ key, label }) => ({ key, header: label, render: accessSelect(key, label) })),
            ]}
          />
        </SectionCard>

        <SectionCard title="Special permissions" subtitle="Extra things a role may do. The role also needs to be able to open the page.">
          {draftPermissions ? (
            <DataTable
              caption="Special permissions for each role"
              rows={PERMISSIONS}
              rowKey={(permission) => permission.key}
              emptyMessage="No permissions."
              columns={[
                { key: "permission", header: "Permission", isMainColumn: true, render: ({ label, note }) => <span className={styles["permission-cell"]}><b>{label}</b><small>{note}</small></span> },
                { key: "owner", header: "Owner", render: () => <span className={styles["owner-full-access"]}><Lock aria-hidden="true" strokeWidth={1.8} />Always</span> },
                ...LISTED_ROLES.map(({ key, label }) => ({ key, header: label, render: permissionSelect(key, label) })),
              ]}
            />
          ) : (
            <p className={styles["roles-status-message"]}>Not set up yet. Run supabase/migrations/036_bill-service-charge.sql in the Supabase SQL Editor.</p>
          )}
        </SectionCard>
        </div>

        <aside className={styles["owner-only-box"]} aria-labelledby="role-changes-title">
          <h2 id="role-changes-title" className={styles["owner-only-title"]}><Lock aria-hidden="true" strokeWidth={1.8} />What each role can change</h2>
          <p className={styles["owner-only-text"]}>Set by the database, on the pages they can open.</p>
          {WHAT_EACH_ROLE_CHANGES.map(({ role, can }) => (
            <div key={role} className={styles["role-changes"]}>
              <h3>{role}</h3>
              <ul className={styles["owner-only-list"]}>{can.map((item) => <li key={item}>{item}</li>)}</ul>
            </div>
          ))}
        </aside>
      </div>
      {toast}
    </>
  );
}
