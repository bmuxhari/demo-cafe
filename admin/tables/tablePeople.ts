/* How many people are, or were, at the tables (orders.people_count, 039_people-at-table.sql). Everyone at a table enters the
   same number with their own order, and so does a second order, so the numbers of one visit are never added up: the
   highest one counts. */
import type { LiveOrder } from "../live-orders/useLiveOrders";

type PeopleOrder = Pick<LiveOrder, "table" | "peopleCount" | "placedAt" | "paidAt">;
const VISIT_GAP = 3 * 60 * 60 * 1000; // this long after a table's last order, an order is from new guests

export const peopleText = (count: number) => `${count} ${count === 1 ? "person" : "people"}`;

/* The people at one table, from the orders of one visit; null when none of them says */
export function peopleAtTable(orders: Pick<LiveOrder, "peopleCount">[]): number | null {
  const counts = orders.map((order) => order.peopleCount).filter((count): count is number => count !== null);
  return counts.length ? Math.max(...counts) : null;
}

/* Everyone who came, visit by visit. A table's next visit starts with the first order after everything before it was paid,
   or long after its last order. */
export function countPeople(orders: PeopleOrder[]): number {
  let total = 0;
  for (const table of new Set(orders.map((order) => order.table))) {
    let visit: PeopleOrder[] = [];
    for (const order of orders.filter((one) => one.table === table).sort((a, b) => a.placedAt - b.placedAt)) {
      const last = visit[visit.length - 1];
      if (last && (order.placedAt - last.placedAt > VISIT_GAP || visit.every((one) => one.paidAt !== null && one.paidAt <= order.placedAt))) {
        total += peopleAtTable(visit) ?? 0;
        visit = [];
      }
      visit.push(order);
    }
    total += peopleAtTable(visit) ?? 0;
  }
  return total;
}
