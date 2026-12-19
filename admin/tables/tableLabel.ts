/* How a table number reads in the admin. Table 0 is the takeaway counter: walk-in takeaway orders that staff place
   (Tables > New order, supabase/migrations/046_walk-in-orders.sql). It is never a real table. */
export const TAKEAWAY = 0;
export const isTakeaway = (table: number) => table === TAKEAWAY;
export const tableLabel = (table: number) => (isTakeaway(table) ? "Takeaway" : `Table ${table}`);
