/* Customers, from Supabase: everyone who has ordered (they log in with WhatsApp on the customer site), their stars for
   each reward, rewards waiting, how often they come and what they spend. Stars and rewards are the ones the site keeps
   (place_customer_order, 040_rewards.sql); the rewards are set on the Offers page. Owners and managers only. */
import { useState } from "react";
import { Copy, Gift, Phone, ReceiptText, Repeat, Star, UserPlus, UsersRound } from "lucide-react";
import { StatCard, StatCardRow } from "../components/StatCard";
import { SectionCard } from "../components/SectionCard";
import { FilterPills } from "../components/FilterPills";
import { DateCalendar, DateSelect, isInDates, useDateFilter, type DateChoice } from "../components/DateFilter";
import { FilterBar, NAME_SORTS, SortSelect, compareNames } from "../components/FilterBar";
import { StatusPill } from "../components/StatusPill";
import { DataTable } from "../components/DataTable";
import { RowActionsMenu } from "../components/RowActionsMenu";
import { AdminModal } from "../components/AdminModal";
import { AdminButton } from "../components/AdminButton";
import { useAdminToast } from "../components/useAdminToast";
import { canSeeCustomers, useStaffMember } from "../supabase/useAdminSession";
import { problemMessage } from "../supabase/adminSupabaseRequests";
import { useSupabaseData } from "../supabase/useSupabaseData";
import { DAY, dayAndTime, rupees, shortDate } from "../sample-data/sampleCafeHistory";
import type { LiveOrder } from "../live-orders/useLiveOrders";
import { readCustomerOrders, readCustomers, type CustomerSummary, type CustomersData } from "./useCustomersData";
import { rewardName, rewardText } from "../live-orders/useLiveOrders";
import styles from "./CustomersPage.module.css";
import { tableLabel } from "../tables/tableLabel";

type FilterKey = "all" | "reward" | "regulars" | "new" | "away";
const AWAY_DAYS = 30; // "Not in for 30 days"
const DATE_CHOICES: DateChoice[] = ["all", "today", "yesterday", "last-7-days", "last-30-days", "one-date", "between"];
type SortKey = "last-new" | "last-old" | "name-az" | "name-za" | "spent" | "orders" | "stars";
const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "last-new", label: "Last order, newest" }, { value: "last-old", label: "Last order, oldest" }, ...NAME_SORTS,
  { value: "spent", label: "Most spent" }, { value: "orders", label: "Most orders" }, { value: "stars", label: "Most stars" },
];
const SORT_CUSTOMERS: Record<SortKey, (a: CustomerSummary, b: CustomerSummary) => number> = {
  "last-new": () => 0, // the latest comes first whenever two customers are level
  "last-old": (a, b) => (a.lastVisit ?? 0) - (b.lastVisit ?? 0),
  "name-az": (a, b) => compareNames(a.name, b.name),
  "name-za": (a, b) => compareNames(b.name, a.name),
  spent: (a, b) => b.spent - a.spent,
  orders: (a, b) => b.orderCount - a.orderCount,
  stars: (a, b) => starCount(b) - starCount(a),
};
type CustomerOrdersState = { status: "loading" } | { status: "problem"; message: string } | { status: "ready"; orders: LiveOrder[] };

const formatPhone = (phone: string) => `+91 ${phone.slice(0, 5)} ${phone.slice(5)}`;

export function CustomersPage({ searchText }: { searchText: string }) {
  if (!canSeeCustomers(useStaffMember())) {
    return <p className={styles["customers-status-message"]}>Customers' names and phone numbers are only shown to the owner and managers.</p>;
  }
  return <CustomersLoader searchText={searchText} />;
}

function CustomersLoader({ searchText }: { searchText: string }) {
  const { state, reload } = useSupabaseData(readCustomers);
  if (state.status === "loading") return <p className={styles["customers-status-message"]} role="status">Loading customers…</p>;
  if (state.status === "problem") {
    return (
      <div className={styles["customers-status-message"]} role="alert">
        <p>We couldn't load the customers. {state.message}</p>
        <AdminButton variant="secondary" onClick={() => void reload()}>Try again</AdminButton>
      </div>
    );
  }
  return <CustomersList data={state.data} searchText={searchText} />;
}

function CustomersList({ data, searchText }: { data: CustomersData; searchText: string }) {
  const { monthStart } = data;
  const [activeFilter, setActiveFilter] = useState<FilterKey>("all");
  const dateFilter = useDateFilter("all"); // by each customer's last order
  const [sortKey, setSortKey] = useState<SortKey>("last-new");
  const [customerToShow, setCustomerToShow] = useState<CustomerSummary | null>(null);
  const [customerOrders, setCustomerOrders] = useState<CustomerOrdersState>({ status: "loading" });
  const { toast, showToast } = useAdminToast();

  const summaries = data.customers.filter((customer) => customer.orderCount > 0);
  const isRegular = (customer: CustomerSummary) => customer.ordersThisMonth >= 4;
  const isNew = (customer: CustomerSummary) => customer.since >= monthStart;
  const hasRewardWaiting = (customer: CustomerSummary) => customer.cards.some((card) => card.isReady);
  const waitingByReward = new Map<string, number>();
  for (const customer of summaries) for (const card of customer.cards) if (card.isReady) waitingByReward.set(card.name, (waitingByReward.get(card.name) ?? 0) + 1);
  const isAway = (customer: CustomerSummary) => (customer.lastVisit ?? 0) < Date.now() - AWAY_DAYS * DAY;
  const matchesFilter: Record<FilterKey, (customer: CustomerSummary) => boolean> = {
    all: () => true, reward: hasRewardWaiting, regulars: isRegular, new: isNew, away: isAway,
  };
  const words = searchText.trim().toLowerCase().replace(/\s+/g, "");
  const inDates = summaries.filter((customer) => dateFilter.choice === "all" || isInDates(customer.lastVisit, dateFilter.range));
  const visibleCustomers = inDates
    .filter(matchesFilter[activeFilter])
    .filter((customer) => !words || customer.name.toLowerCase().replace(/\s+/g, "").includes(words) || customer.phone.includes(words.replace(/^\+?91/, "")))
    .sort((a, b) => SORT_CUSTOMERS[sortKey](a, b) || (b.lastVisit ?? 0) - (a.lastVisit ?? 0));

  async function copyPhone(customer: CustomerSummary) {
    try { await navigator.clipboard.writeText(`+91${customer.phone}`); showToast(`${customer.name}'s number copied`); }
    catch { showToast("Couldn't copy. Select the number and copy it.", "error"); }
  }

  async function showOrders(customer: CustomerSummary) {
    setCustomerToShow(customer);
    setCustomerOrders({ status: "loading" });
    try { setCustomerOrders({ status: "ready", orders: await readCustomerOrders(customer.id) }); }
    catch (problem) { setCustomerOrders({ status: "problem", message: problemMessage(problem) }); }
  }

  return (
    <>
      <StatCardRow>
        <StatCard label="Customers" value={summaries.length} Icon={UsersRound} note="Everyone who has ordered" />
        <StatCard label="New this month" value={summaries.filter(isNew).length} Icon={UserPlus} note="First logged in this month" />
        <StatCard label="Regulars" value={summaries.filter(isRegular).length} Icon={Repeat} note="4 or more orders this month" />
        <StatCard
          label="Rewards waiting" value={summaries.filter(hasRewardWaiting).length} Icon={Gift}
          note={[...waitingByReward].map(([name, count]) => `${count} × ${name}`).join(", ") || "None waiting"}
        />
      </StatCardRow>

      <SectionCard
        title="All customers"
        subtitle="Each order earns one star, for the reward its size falls in (before discounts). With all its stars within a month, the next order in that range gets the reward. Stars and rewards not used in that month are lost. The rewards are set on the Offers page."
        tools={
          <FilterPills
            groupLabel="Show customers"
            activeKey={activeFilter}
            onChange={setActiveFilter}
            options={[
              { key: "all", label: "All", count: inDates.length },
              { key: "reward", label: "Reward waiting", count: inDates.filter(hasRewardWaiting).length },
              { key: "regulars", label: "Regulars", count: inDates.filter(isRegular).length },
              { key: "new", label: "New", count: inDates.filter(isNew).length },
              { key: "away", label: `Not in for ${AWAY_DAYS} days`, count: inDates.filter(isAway).length },
            ]}
          />
        }
      >
        <FilterBar
          searchText={searchText}
          isChanged={activeFilter !== "all" || dateFilter.isChanged || sortKey !== "last-new"}
          onClear={() => { setActiveFilter("all"); dateFilter.reset(); setSortKey("last-new"); }}
          note={<>{dateFilter.choice !== "all" && <>Last order: <b>{dateFilter.range.label}</b> · </>}{visibleCustomers.length} {visibleCustomers.length === 1 ? "customer" : "customers"}</>}
        >
          <DateSelect filter={dateFilter} choices={DATE_CHOICES} label="Last order" />
          <SortSelect value={sortKey} onChange={setSortKey} options={SORT_OPTIONS} />
        </FilterBar>
        <DateCalendar filter={dateFilter} label="Last order" />
        <DataTable
          caption="Customers"
          rows={visibleCustomers}
          rowKey={(customer) => customer.id}
          emptyMessage={words ? `No customers match "${searchText.trim()}".` : summaries.length ? "No customers here. Try other dates or filters." : "No customers yet. Everyone who orders on the site will appear here."}
          columns={[
            { key: "customer", header: "Customer", isMainColumn: true, render: (customer) => <span className={styles["customer-cell"]}><b>{customer.name}</b><small>{formatPhone(customer.phone)}</small></span> },
            {
              key: "stars", header: "Stars", render: (customer) => (
                <span className={styles["stars-cell"]}>
                  {customer.cards.some((card) => !card.isReady) ? customer.cards.filter((card) => !card.isReady).map((card) =>
                    <StarRow key={card.rule} name={card.name} stars={card.stars} starsNeeded={card.starsNeeded} />) : "—"}
                </span>
              ),
            },
            {
              // rewards with all their stars, and the last day they can be used
              key: "reward-cycle", header: "Reward cycle", render: (customer) => (
                <span className={styles["stars-cell"]}>
                  {customer.cards.some((card) => card.isReady) ? customer.cards.filter((card) => card.isReady).map((card) =>
                    <StatusPill key={card.rule} tone="green">{card.name} ready{card.endsAt ? ` till ${validTill(card.endsAt)}` : ""}</StatusPill>) : "—"}
                </span>
              ),
            },
            { key: "orders", header: "Orders", isHiddenOnSmallTablet: true, render: (customer) => customer.orderCount },
            { key: "spent", header: "Spent", render: (customer) => rupees(customer.spent) },
            { key: "last", header: "Last order", render: (customer) => (customer.lastVisit ? dayAndTime(customer.lastVisit) : "—") },
            {
              key: "actions", header: "", render: (customer) => (
                <RowActionsMenu
                  menuLabel={`${customer.name} actions`}
                  actions={[
                    { label: "See orders", Icon: ReceiptText, onSelect: () => void showOrders(customer) },
                    { label: "Copy phone number", Icon: Copy, onSelect: () => copyPhone(customer) },
                    { label: "Call", Icon: Phone, onSelect: () => { window.location.href = `tel:+91${customer.phone}`; } },
                  ]}
                />
              ),
            },
          ]}
        />
      </SectionCard>

      {customerToShow && (
        <AdminModal
          title={customerToShow.name}
          subtitle={`${formatPhone(customerToShow.phone)} · customer since ${shortDate(customerToShow.since)}`}
          onClose={() => setCustomerToShow(null)}
          isWide
          footer={<AdminButton variant="secondary" onClick={() => setCustomerToShow(null)}>Close</AdminButton>}
        >
          <dl className={styles["customer-facts"]}>
            <div><dt>Orders</dt><dd>{customerToShow.orderCount}</dd></div>
            <div><dt>Spent</dt><dd>{rupees(customerToShow.spent)}</dd></div>
            <div><dt>Average bill</dt><dd>{rupees(customerToShow.orderCount ? customerToShow.spent / customerToShow.orderCount : 0)}</dd></div>
            {customerToShow.cards.map((card) => <div key={card.rule}><dt>{card.name}</dt><dd>{card.isReady ? "Ready" : `${card.stars} of ${card.starsNeeded} stars`}{card.endsAt ? `, till ${validTill(card.endsAt)}` : ""}</dd></div>)}
          </dl>
          <h3 className={styles["customer-orders-title"]}>Last {Math.min(10, customerToShow.orderCount)} orders</h3>
          {customerOrders.status === "loading" && <p className={styles["customer-orders-note"]} role="status">Loading orders…</p>}
          {customerOrders.status === "problem" && <p className={styles["customer-orders-note"]} role="alert">We couldn't load the orders. {customerOrders.message}</p>}
          {customerOrders.status === "ready" && (
            <ul className={styles["customer-order-list"]}>
              {customerOrders.orders.map((order) => (
                <li key={order.id}>
                  <span className={styles["customer-order-main"]}>
                    <b>#{order.number}</b> · {dayAndTime(order.placedAt)} · {tableLabel(order.table)}
                    <small>{order.items.map((item) => `${item.qty} × ${item.name}`).join(", ")}</small>
                  </span>
                  {(order.status as string) === "cancelled" ? (
                    // cancelled by the café: not a sale, and its stars and rewards were put right
                    <span className={styles["customer-order-total"]}>
                      <s>{rupees(order.total)}</s>
                      <small>cancelled</small>
                    </span>
                  ) : (
                    <span className={styles["customer-order-total"]}>
                      {rupees(order.total)}
                      {order.freeDrinkName && <small>free {order.freeDrinkName}</small>}
                      {order.freeDessertName && <small>free {order.freeDessertName}</small>}
                      {order.reward && <small>{rewardText(order.reward)}</small>}
                      {order.usedReward && !order.reward && !order.freeDessertName && !order.freeDrinkName && <small>star reward</small>}
                      {order.starRule && <small>+1 {rewardName(order.starRule)} star</small>}
                      {order.starEarned && <small>+1 dessert star</small>}
                      {order.drinkStarEarned && <small>+1 beverage star</small>}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </AdminModal>
      )}
      {toast}
    </>
  );
}

/* the last day a reward's month runs to: "17/01/2027" */
const validTill = (endsAt: number) => new Date(endsAt - 1).toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata" });
const starCount = (customer: CustomerSummary) => customer.cards.reduce((sum, card) => sum + (card.isReady ? card.starsNeeded : card.stars), 0);

/* One reward's row of stars, with its name */
function StarRow({ name, stars, starsNeeded }: { name: string; stars: number; starsNeeded: number }) {
  return (
    <span className={styles["star-row"]} aria-label={`${name}: ${stars} of ${starsNeeded} stars`} title={name}>
      <small>{name.replace(/^Reward /, "")}</small>
      {Array.from({ length: starsNeeded }, (_, index) => (
        <Star key={index} aria-hidden="true" strokeWidth={1.8} className={index < stars ? styles["star-earned"] : styles["star-empty"]} />
      ))}
    </span>
  );
}
