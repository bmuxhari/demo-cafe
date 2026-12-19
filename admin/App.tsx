/* Shows the login until staff log in (Supabase), then the admin page from the address (#/live-orders, #/menu …). */
import "./admin-tokens.css";
import "./admin-theme.css";
import { useEffect, useState, type ComponentType } from "react";
import { AdminLayout } from "./layout/AdminLayout";
import { ADMIN_PAGES, type AdminPageKey } from "./layout/AdminSidebar";
import { AdminLoginChecking, AdminLoginPage } from "./login/AdminLoginPage";
import { AdminSetPasswordPage } from "./login/AdminSetPasswordPage";
import { ClearSearchContext } from "./components/FilterBar";
import { StaffMemberContext, canOpenPage, useAdminSession } from "./supabase/useAdminSession";
import { DashboardPage } from "./dashboard/DashboardPage";
import { LiveOrdersPage } from "./live-orders/LiveOrdersPage";
import { TablesPage } from "./tables/TablesPage";
import { PaymentsPage } from "./payments/PaymentsPage";
import { RefundsPage } from "./refunds/RefundsPage";
import { MenuPage } from "./menu/MenuPage";
import { OffersPage } from "./offers/OffersPage";
import { CustomersPage } from "./customers/CustomersPage";
import { ReportsPage } from "./reports/ReportsPage";
import { StaffPage } from "./staff/StaffPage";
import { RolesPage } from "./roles/RolesPage";
import { SettingsPage } from "./settings/SettingsPage";

// Each sidebar page and, when it has a search box, the hint shown in it
const PAGE_CONTENT: Record<AdminPageKey, { Page: ComponentType<{ searchText: string }>; searchPlaceholder?: string }> = {
  dashboard: { Page: DashboardPage },
  "live-orders": { Page: LiveOrdersPage, searchPlaceholder: "Table, order no. or item…" },
  tables: { Page: TablesPage, searchPlaceholder: "Table number or guest…" },
  payments: { Page: PaymentsPage, searchPlaceholder: "Order no., table or customer…" },
  refunds: { Page: RefundsPage, searchPlaceholder: "Order no., table, customer or problem…" },
  menu: { Page: MenuPage, searchPlaceholder: "Item or category…" },
  offers: { Page: OffersPage },
  customers: { Page: CustomersPage, searchPlaceholder: "Name or phone…" },
  reports: { Page: ReportsPage, searchPlaceholder: "Item, customer or phone…" },
  staff: { Page: StaffPage, searchPlaceholder: "Name, email or phone…" },
  roles: { Page: RolesPage },
  settings: { Page: SettingsPage },
};

function readPageFromAddress(): AdminPageKey {
  const key = window.location.hash.replace(/^#\/?/, "");
  return ADMIN_PAGES.find((page) => page.key === key)?.key ?? "dashboard";
}

export function App() {
  const { session, logIn, logOut, setPassword, sendPasswordEmail } = useAdminSession();
  const isLoggedIn = session.status === "logged-in";
  const [askedPageKey, setActivePageKey] = useState<AdminPageKey>(readPageFromAddress);
  // a page this person can't open (Roles & permissions) shows their first allowed page instead
  const activePageKey = session.status === "logged-in" && !canOpenPage(session.staffMember, askedPageKey)
    ? ADMIN_PAGES.find((page) => canOpenPage(session.staffMember, page.key))?.key ?? "live-orders"
    : askedPageKey;
  const [searchText, setSearchText] = useState(""); // cleared when you change page

  useEffect(() => {
    const followAddress = () => { setActivePageKey(readPageFromAddress()); setSearchText(""); };
    window.addEventListener("hashchange", followAddress);
    return () => window.removeEventListener("hashchange", followAddress);
  }, []);

  const activePage = ADMIN_PAGES.find((page) => page.key === activePageKey) ?? ADMIN_PAGES[0];

  useEffect(() => {
    document.title = isLoggedIn ? `${activePage.label} · Demo Cafe Admin` : "Log in · Demo Cafe Admin";
    window.scrollTo({ top: 0 });
  }, [activePage, isLoggedIn]);

  if (session.status === "checking") return <AdminLoginChecking />;
  if (session.status === "logged-out") return <AdminLoginPage onLogIn={logIn} onForgotPassword={sendPasswordEmail} notice={session.notice} />;
  if (session.status === "set-password") return <AdminSetPasswordPage email={session.email} onSetPassword={setPassword} onCancel={() => void logOut()} />;
  const { Page, searchPlaceholder } = PAGE_CONTENT[activePage.key];

  return (
    <StaffMemberContext.Provider value={session.staffMember}>
      <AdminLayout
        activePageKey={activePage.key}
        pageTitle={activePage.label}
        pageSubtitle={activePage.subtitle}
        searchPlaceholder={searchPlaceholder}
        searchValue={searchText}
        onSearchChange={setSearchText}
        staffMember={session.staffMember}
        onLogOut={logOut}
      >
        <ClearSearchContext.Provider value={() => setSearchText("")}>
          <Page key={activePage.key} searchText={searchText} />
        </ClearSearchContext.Provider>
      </AdminLayout>
    </StaffMemberContext.Provider>
  );
}
