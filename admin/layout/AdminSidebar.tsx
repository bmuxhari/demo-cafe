/* The left menu: Demo Cafe logo, the admin pages in groups, and who is logged in. */
import {
  Armchair, ChartColumn, CircleArrowLeft, ClipboardList, Coffee, CreditCard, LayoutDashboard,
  LogOut, Settings, ShieldCheck, TicketPercent, UserRound, UsersRound, type LucideIcon,
} from "lucide-react";
import { canOpenPage, type StaffMember, type StaffRole } from "../supabase/useAdminSession";
import styles from "./AdminSidebar.module.css";

export type AdminPageKey =
  | "dashboard" | "live-orders" | "tables" | "payments" | "refunds"
  | "menu" | "offers" | "customers" | "reports" | "staff" | "roles" | "settings";

type AdminPage = { key: AdminPageKey; label: string; subtitle: string; Icon: LucideIcon };

export const ADMIN_NAV_GROUPS: { heading: string; pages: AdminPage[] }[] = [
  { heading: "Overview", pages: [
    { key: "dashboard", label: "Dashboard", subtitle: "Today at the cafe, at a glance", Icon: LayoutDashboard },
  ] },
  { heading: "Service", pages: [
    { key: "live-orders", label: "Live orders", subtitle: "Every order as it comes in, table by table", Icon: ClipboardList },
    { key: "tables", label: "Tables", subtitle: "Who is sitting where, and each table's ordering link", Icon: Armchair },
    { key: "payments", label: "Payments", subtitle: "Every bill: paid, waiting to pay or refunded", Icon: CreditCard },
    { key: "refunds", label: "Refunds & complaints", subtitle: "Cancelled orders, refunds and customer issues", Icon: CircleArrowLeft },
  ] },
  { heading: "Menu", pages: [
    { key: "menu", label: "Menu & pricing", subtitle: "Items, prices, photos and what is sold out", Icon: Coffee },
    { key: "offers", label: "Offers", subtitle: "Discounts and rewards", Icon: TicketPercent },
  ] },
  { heading: "Business", pages: [
    { key: "customers", label: "Customers", subtitle: "Everyone who orders at Demo Cafe", Icon: UserRound },
    { key: "reports", label: "Reports", subtitle: "Sales, best sellers and busy hours", Icon: ChartColumn },
    { key: "staff", label: "Staff", subtitle: "Your team and their logins", Icon: UsersRound },
  ] },
  { heading: "System", pages: [
    { key: "roles", label: "Roles & permissions", subtitle: "Who can see and change what", Icon: ShieldCheck },
    { key: "settings", label: "Settings", subtitle: "Cafe details, tables and the kitchen PIN", Icon: Settings },
  ] },
];

export const ADMIN_PAGES = ADMIN_NAV_GROUPS.flatMap((group) => group.pages);

/* The cafe logo, the same picture as on the customer site (public/images/logo.png) */
export function BrandLogo() {
  return <img src="images/logo.png" alt="" width="450" height="450" />;
}

// Shown under the name in the user card
const ROLE_LABELS: Record<StaffRole, { label: string; access: string }> = {
  owner: { label: "Owner", access: "Full access" },
  manager: { label: "Manager", access: "Runs the cafe day to day" },
  cashier: { label: "Cashier", access: "Orders and payments" },
  kitchen: { label: "Kitchen", access: "Orders to prepare" },
};

type AdminSidebarProps = {
  activePageKey: AdminPageKey;
  isOpenOnPhone: boolean;
  onNavigate: () => void;
  staffMember: StaffMember;
  newOrderCount: number; // new orders nobody has opened yet, shown on "Live orders" (useOrderNotifications.ts)
  onLogOut: () => void;
};

export function AdminSidebar({ activePageKey, isOpenOnPhone, onNavigate, staffMember, newOrderCount, onLogOut }: AdminSidebarProps) {
  const role = ROLE_LABELS[staffMember.role] ?? { label: staffMember.role, access: "" };
  const initial = staffMember.fullName.trim().charAt(0).toUpperCase() || "?";
  return (
    <aside
      id="admin-sidebar"
      className={`${styles["admin-sidebar"]} ${isOpenOnPhone ? styles["admin-sidebar-open-on-phone"] : ""}`}
      aria-label="Admin menu"
    >
      <a href={`#/${ADMIN_PAGES.find((page) => canOpenPage(staffMember, page.key))?.key ?? "dashboard"}`} className={styles["sidebar-brand-link"]} onClick={onNavigate} title="Demo Cafe Admin">
        <span className={styles["sidebar-brand-badge"]}><BrandLogo /></span>
        <span className={styles["sidebar-brand-text"]}>
          <b className={styles["sidebar-brand-name"]}>Demo Cafe</b>
          <small className={styles["sidebar-brand-tag"]}>Admin</small>
        </span>
      </a>

      <nav className={styles["sidebar-nav"]}>
        {/* only the pages this person may open (Roles & permissions); a group with none of them is left out */}
        {ADMIN_NAV_GROUPS.map((group) => ({ ...group, pages: group.pages.filter((page) => canOpenPage(staffMember, page.key)) }))
          .filter((group) => group.pages.length > 0).map((group) => (
          <div key={group.heading} className={styles["sidebar-nav-group"]}>
            <h2 className={styles["sidebar-nav-group-heading"]}>{group.heading}</h2>
            <ul>
              {group.pages.map(({ key, label, Icon }) => {
                const isActive = key === activePageKey;
                const badge = key === "live-orders" ? newOrderCount : 0;
                const badgeText = badge > 99 ? "99+" : String(badge);
                return (
                  <li key={key}>
                    <a
                      href={`#/${key}`}
                      className={`${styles["sidebar-nav-link"]} ${isActive ? styles["sidebar-nav-link-active"] : ""}`}
                      aria-current={isActive ? "page" : undefined}
                      aria-label={badge ? `${label}, ${badge} new ${badge === 1 ? "order" : "orders"}` : undefined}
                      title={badge ? `${label}: ${badge} new ${badge === 1 ? "order" : "orders"}` : label}
                      onClick={onNavigate}
                    >
                      <Icon aria-hidden="true" strokeWidth={1.8} />
                      <span className={styles["sidebar-nav-link-label"]}>{label}</span>
                      {badge > 0 && <span className={styles["sidebar-nav-badge"]} aria-hidden="true">{badgeText}</span>}
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* The staff member who is logged in (from staff_members in Supabase) */}
      <div className={styles["sidebar-user-card"]} title={`${staffMember.fullName}: ${role.label}. ${staffMember.email}`}>
        <span className={styles["sidebar-user-avatar"]} aria-hidden="true">{initial}</span>
        <span className={styles["sidebar-user-text"]}>
          <b className={styles["sidebar-user-name"]}>{staffMember.fullName}</b>
          <small className={styles["sidebar-user-role"]}>{role.label}{role.access && ` · ${role.access}`}</small>
        </span>
        <button type="button" className={styles["sidebar-logout-button"]} onClick={onLogOut} aria-label="Log out" title="Log out">
          <LogOut aria-hidden="true" strokeWidth={1.8} />
        </button>
      </div>
    </aside>
  );
}
