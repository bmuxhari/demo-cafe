/* Staff: who can log in to this admin, with which role (real logins in Supabase).
   Only the owner manages staff: add someone (Supabase emails them a link to set their password), change their
   role, turn their access off when they leave, send a new password email, or remove them. */
import { useState } from "react";
import { ChefHat, Crown, KeyRound, MailCheck, Pencil, Plus, ShieldOff, Trash2, UserRoundCheck, UsersRound } from "lucide-react";
import { StatCard, StatCardRow } from "../components/StatCard";
import { SectionCard } from "../components/SectionCard";
import { FilterPills } from "../components/FilterPills";
import { FilterBar, NAME_SORTS, SortSelect, compareNames } from "../components/FilterBar";
import { StatusPill } from "../components/StatusPill";
import { DataTable } from "../components/DataTable";
import { RowActionsMenu } from "../components/RowActionsMenu";
import { AdminButton } from "../components/AdminButton";
import { AdminModal, FormField, ModalSection, formInputClass, formTwoColumnClass } from "../components/AdminModal";
import { useAdminToast } from "../components/useAdminToast";
import { PageHeaderActions } from "../layout/PageHeaderActions";
import { dayAndTime } from "../sample-data/sampleCafeHistory";
import { problemMessage } from "../supabase/adminSupabaseRequests";
import { useStaffMember } from "../supabase/useAdminSession";
import { useSupabaseData } from "../supabase/useSupabaseData";
import { STAFF_ROLES, inviteStaff, readStaff, removeStaff, roleLabel, sendPasswordEmail, updateStaff, type StaffPerson, type StaffRole } from "./useStaffData";
import styles from "./StaffPage.module.css";

type FilterKey = "all" | StaffRole | "off";
type SortKey = "role" | "name-az" | "name-za" | "login-new" | "login-old";
const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "role", label: "Role" }, ...NAME_SORTS, { value: "login-new", label: "Last login, newest" }, { value: "login-old", label: "Last login, oldest" },
];
const rankOf = (person: StaffPerson) => STAFF_ROLES.findIndex((role) => role.key === person.role);
const SORT_STAFF: Record<SortKey, (a: StaffPerson, b: StaffPerson) => number> = {
  role: (a, b) => Number(b.isActive) - Number(a.isActive) || rankOf(a) - rankOf(b), // access off comes last
  "name-az": (a, b) => compareNames(a.fullName, b.fullName),
  "name-za": (a, b) => compareNames(b.fullName, a.fullName),
  // whoever has never logged in comes last both ways
  "login-new": (a, b) => Number(!a.lastLogin) - Number(!b.lastLogin) || (b.lastLogin ?? 0) - (a.lastLogin ?? 0),
  "login-old": (a, b) => Number(!a.lastLogin) - Number(!b.lastLogin) || (a.lastLogin ?? 0) - (b.lastLogin ?? 0),
};
const ROLE_TONE: Record<StaffRole, "green" | "sage" | "orange" | "grey"> = { owner: "green", manager: "green", cashier: "sage", kitchen: "orange" };
const formatPhone = (phone: string) => `+91 ${phone.slice(0, 5)} ${phone.slice(5)}`;

export function StaffPage({ searchText }: { searchText: string }) {
  const { state, reload } = useSupabaseData(readStaff, 60_000);
  if (state.status === "loading") return <p className={styles["staff-status-message"]} role="status">Loading staff…</p>;
  if (state.status === "problem") {
    return (
      <div className={styles["staff-status-message"]} role="alert">
        <p>We couldn't load the staff. {state.message}</p>
        <AdminButton variant="secondary" onClick={() => void reload()}>Try again</AdminButton>
      </div>
    );
  }
  return <StaffBoard staff={state.data} reload={reload} searchText={searchText} />;
}

function StaffBoard({ staff, reload, searchText }: { staff: StaffPerson[]; reload: () => Promise<void>; searchText: string }) {
  const me = useStaffMember();
  const [activeFilter, setActiveFilter] = useState<FilterKey>("all");
  const [sortKey, setSortKey] = useState<SortKey>("role");
  const [personBeingEdited, setPersonBeingEdited] = useState<StaffPerson | "new" | null>(null);
  const [personToRemove, setPersonToRemove] = useState<StaffPerson | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const { toast, showToast } = useAdminToast();
  const isMe = (person: StaffPerson) => person.userId === me?.userId;

  const words = searchText.trim().toLowerCase();
  const matchesFilter = (person: StaffPerson) => (activeFilter === "all" ? true : activeFilter === "off" ? !person.isActive : person.role === activeFilter && person.isActive);
  const visibleStaff = staff
    .filter(matchesFilter)
    .filter((person) => !words || person.fullName.toLowerCase().includes(words) || person.email.toLowerCase().includes(words) || person.phone.includes(words))
    .sort((a, b) => SORT_STAFF[sortKey](a, b) || compareNames(a.fullName, b.fullName));
  const countRole = (role: StaffRole) => staff.filter((person) => person.role === role && person.isActive).length;

  // every change: save, say how it went, then read the list again
  async function run(work: () => Promise<string>) {
    setIsSaving(true);
    try {
      showToast(await work());
      setPersonBeingEdited(null);
      setPersonToRemove(null);
    } catch (problem) {
      showToast(problemMessage(problem), "error");
    } finally {
      setIsSaving(false);
      await reload();
    }
  }
  const savePerson = (person: { fullName: string; email: string; phone: string; role: StaffRole }) => run(async () => {
    if (personBeingEdited === "new") {
      const { invited } = await inviteStaff(person);
      return invited ? `${person.fullName} added. Supabase emailed ${person.email} a link to set their password.` : `${person.fullName} added back. They log in with their old password.`;
    }
    const current = personBeingEdited as StaffPerson;
    await updateStaff(current.userId, { fullName: person.fullName, phone: person.phone, role: isMe(current) ? undefined : person.role });
    return `${person.fullName} saved`;
  });
  const setAccess = (person: StaffPerson, isActive: boolean) => run(async () => {
    await updateStaff(person.userId, { isActive });
    return isActive ? `${person.fullName} can log in again` : `${person.fullName} can't log in any more`;
  });
  const emailPassword = (person: StaffPerson) => run(async () => {
    await sendPasswordEmail(person.userId);
    return `Supabase emailed ${person.email} a link to set a new password`;
  });

  return (
    <>
      <PageHeaderActions>
        <AdminButton Icon={Plus} onClick={() => setPersonBeingEdited("new")}>Add staff</AdminButton>
      </PageHeaderActions>

      <StatCardRow>
        <StatCard label="Staff with access" value={staff.filter((person) => person.isActive).length} Icon={UsersRound} note={`${staff.filter((person) => !person.isActive).length} turned off`} />
        <StatCard label="Owners & managers" value={countRole("owner") + countRole("manager")} Icon={Crown} note={`${countRole("owner")} owner${countRole("owner") === 1 ? "" : "s"}, ${countRole("manager")} manager${countRole("manager") === 1 ? "" : "s"}`} />
        <StatCard label="Cashiers & waiters" value={countRole("cashier")} Icon={UserRoundCheck} note="Orders, tables, bills" />
        <StatCard label="Kitchen" value={countRole("kitchen")} Icon={ChefHat} note="Orders to prepare" />
      </StatCardRow>

      <SectionCard
        title="Everyone who can log in"
        subtitle="Each person logs in with their own email. Roles & permissions decides which pages each role sees."
        tools={
          <FilterPills
            groupLabel="Show staff"
            activeKey={activeFilter}
            onChange={setActiveFilter}
            options={[
              { key: "all", label: "All", count: staff.length },
              { key: "owner", label: "Owner", count: countRole("owner") },
              { key: "manager", label: "Manager", count: countRole("manager") },
              { key: "cashier", label: "Cashier / Waiter", count: countRole("cashier") },
              { key: "kitchen", label: "Kitchen", count: countRole("kitchen") },
              { key: "off", label: "Access off", count: staff.filter((person) => !person.isActive).length },
            ]}
          />
        }
      >
        <FilterBar
          searchText={searchText}
          isChanged={activeFilter !== "all" || sortKey !== "role"}
          onClear={() => { setActiveFilter("all"); setSortKey("role"); }}
          note={`${visibleStaff.length} ${visibleStaff.length === 1 ? "person" : "people"}`}
        >
          <SortSelect value={sortKey} onChange={setSortKey} options={SORT_OPTIONS} />
        </FilterBar>
        <DataTable
          caption="Staff"
          rows={visibleStaff}
          rowKey={(person) => person.userId}
          emptyMessage={words ? `No staff match "${searchText.trim()}".` : "No staff here."}
          columns={[
            {
              key: "name", header: "Name", isMainColumn: true, render: (person) => (
                <span className={styles["person-cell"]}>
                  <span className={styles["person-initial"]} aria-hidden="true">{person.fullName.trim().charAt(0).toUpperCase() || "?"}</span>
                  <span className={styles["person-text"]}>
                    <b>{person.fullName}{isMe(person) ? " (you)" : ""}</b>
                    <small>{person.email || "No email"}</small>
                    {person.phone && <small>{formatPhone(person.phone)}</small>}
                  </span>
                </span>
              ),
            },
            { key: "role", header: "Role", render: (person) => <StatusPill tone={ROLE_TONE[person.role]}>{roleLabel(person.role)}</StatusPill> },
            {
              key: "access", header: "Access", render: (person) => (
                !person.isActive ? <StatusPill tone="grey">Off</StatusPill>
                  : person.invitePending ? <StatusPill tone="orange">Invite sent</StatusPill>
                  : <StatusPill tone="sage">Can log in</StatusPill>
              ),
            },
            { key: "last", header: "Last login", render: (person) => (person.lastLogin ? dayAndTime(person.lastLogin) : "Never") },
            {
              key: "actions", header: "", render: (person) => (
                <RowActionsMenu
                  menuLabel={`${person.fullName} actions`}
                  actions={[
                    { label: "Edit", Icon: Pencil, onSelect: () => setPersonBeingEdited(person) },
                    { label: person.invitePending ? "Send the invite again" : "Email a new password link", Icon: MailCheck, isHidden: !person.isActive || !person.email, onSelect: () => void emailPassword(person) },
                    { label: "Turn access off", Icon: ShieldOff, isHidden: !person.isActive || isMe(person), onSelect: () => void setAccess(person, false) },
                    { label: "Turn access on", Icon: KeyRound, isHidden: person.isActive, onSelect: () => void setAccess(person, true) },
                    { label: "Remove", Icon: Trash2, isDanger: true, isHidden: isMe(person), onSelect: () => setPersonToRemove(person) },
                  ]}
                />
              ),
            },
          ]}
        />
      </SectionCard>

      {personBeingEdited && (
        <StaffModal
          person={personBeingEdited === "new" ? null : personBeingEdited}
          isYou={personBeingEdited !== "new" && isMe(personBeingEdited)}
          isSaving={isSaving}
          otherEmails={staff.filter((person) => personBeingEdited === "new" || person.userId !== personBeingEdited.userId).map((person) => person.email.toLowerCase())}
          onSave={(person) => void savePerson(person)}
          onClose={() => setPersonBeingEdited(null)}
        />
      )}
      {personToRemove && (
        <AdminModal
          title={`Remove ${personToRemove.fullName}?`}
          subtitle="Their login is deleted: they can't log in any more and leave this list."
          onClose={() => setPersonToRemove(null)}
          footer={
            <>
              <AdminButton variant="secondary" onClick={() => setPersonToRemove(null)}>Cancel</AdminButton>
              <AdminButton variant="danger" disabled={isSaving} onClick={() => void run(async () => { await removeStaff(personToRemove.userId); return `${personToRemove.fullName} removed`; })}>Remove</AdminButton>
            </>
          }
        >
          <p>If they might come back, use <b>Turn access off</b> instead.</p>
        </AdminModal>
      )}
      {toast}
    </>
  );
}

function StaffModal({ person, isYou, isSaving, otherEmails, onSave, onClose }: {
  person: StaffPerson | null; isYou: boolean; isSaving: boolean; otherEmails: string[];
  onSave: (person: { fullName: string; email: string; phone: string; role: StaffRole }) => void; onClose: () => void;
}) {
  const [name, setName] = useState(person?.fullName ?? "");
  const [email, setEmail] = useState(person?.email ?? "");
  const [phone, setPhone] = useState(person?.phone ?? "");
  const [role, setRole] = useState<StaffRole>(person?.role ?? "cashier");
  const [errors, setErrors] = useState<Partial<Record<"name" | "email" | "phone", string>>>({});

  function save() {
    const nextErrors: typeof errors = {};
    if (!name.trim()) nextErrors.name = "Enter their name.";
    if (!person) {
      if (!email.trim()) nextErrors.email = "Enter their email. They log in with it.";
      else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) nextErrors.email = "That email doesn't look right. Please check it.";
      else if (otherEmails.includes(email.trim().toLowerCase())) nextErrors.email = "Someone on the staff list already uses this email.";
    }
    if (phone && !/^[6-9]\d{9}$/.test(phone)) nextErrors.phone = "Enter a 10-digit mobile number, or leave it empty.";
    setErrors(nextErrors);
    const firstError = (["name", "email", "phone"] as const).find((field) => nextErrors[field]);
    if (firstError) { document.getElementById(`staff-${firstError}`)?.focus(); return; }
    onSave({ fullName: name.trim(), email: email.trim(), phone, role });
  }

  return (
    <AdminModal
      title={person ? `Edit ${person.fullName}` : "Add staff"}
      onClose={onClose}
      onSubmit={save}
      footer={<><AdminButton variant="secondary" onClick={onClose}>Cancel</AdminButton><AdminButton type="submit" disabled={isSaving}>{isSaving ? "Saving…" : person ? "Save changes" : "Add and send invite"}</AdminButton></>}
    >
      <ModalSection number={1} title="Their details">
        <FormField label="Name" htmlFor="staff-name" error={errors.name}>
          <input id="staff-name" className={formInputClass} value={name} onChange={(event) => setName(event.target.value)} aria-invalid={Boolean(errors.name)} autoComplete="off" maxLength={60} />
        </FormField>
        <div className={formTwoColumnClass}>
          <FormField label="Email" htmlFor="staff-email" error={errors.email} hint={person ? "Their login email can't be changed here." : "They log in with this."}>
            <input id="staff-email" type="email" className={formInputClass} value={email} onChange={(event) => setEmail(event.target.value)} aria-invalid={Boolean(errors.email)} autoComplete="off" disabled={Boolean(person)} />
          </FormField>
          <FormField label="Mobile (optional)" htmlFor="staff-phone" error={errors.phone}>
            <input id="staff-phone" className={formInputClass} inputMode="numeric" value={phone} onChange={(event) => setPhone(event.target.value.replace(/[^\d]/g, "").slice(-10))} aria-invalid={Boolean(errors.phone)} autoComplete="off" />
          </FormField>
        </div>
      </ModalSection>

      <ModalSection number={2} title="Role" note={isYou ? "This is you. Another owner can change your role." : undefined}>
        <div className={styles["role-choice-list"]} role="radiogroup" aria-label="Role">
          {STAFF_ROLES.map((option) => (
            <label key={option.key} className={`${styles["role-choice"]} ${role === option.key ? styles["role-choice-selected"] : ""}`}>
              <input type="radio" name="staff-role" value={option.key} checked={role === option.key} disabled={isYou} onChange={() => setRole(option.key)} />
              <span><b>{option.label}</b><small>{option.description}</small></span>
            </label>
          ))}
        </div>
      </ModalSection>

      {!person && (
        <ModalSection number={3} title="Login" note="Supabase emails them a link. They open it, set their own password, and the admin opens with the pages for their role." />
      )}
    </AdminModal>
  );
}
