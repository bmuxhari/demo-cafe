/* New order (admin > Tables): staff take an order for guests who don't scan the QR, walk-ins and bookings.
   Dine-in on a free table (the first free one is picked for them; with every table busy only Takeaway is left), or
   Takeaway. "Add items" on a table in use adds another order to that table. Items, add-ons, prices, stock and today's
   specials are the menu as customers see it; money off is given only if staff switch it on. No stars or rewards.
   Placing it prints the KOT and BOT by themselves, and it pays and prints like any other order (placeWalkInOrder.ts). */
import { useEffect, useMemo, useState } from "react";
import { Minus, Plus, Search } from "lucide-react";
import { CATEGORIES, MENU, addOnsFor, chargesOn, findItem, isOutOfStock, isServedNow, mostYouCanOrder, priceNow } from "../../menu-data.js";
import { AdminModal, FormField, formInputClass } from "../components/AdminModal";
import { AdminButton } from "../components/AdminButton";
import { PillSelect } from "../components/PillSelect";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { problemMessage } from "../supabase/adminSupabaseRequests";
import { rupees } from "../sample-data/sampleCafeHistory";
import { loadWalkInMenu, placeWalkInOrder, type PlacedOrder } from "./placeWalkInOrder";
import { tableLabel } from "./tableLabel";
import type { TableSummary } from "./useTablesData";
import styles from "./WalkInOrderModal.module.css";

type MenuItem = { id: string; cat: string; name: string; price: number; label?: string; dish?: string; stockLeft?: number };
type Cart = Record<string, number>; // item id (an add-on: "<dish id>~<add-on id>") → how many
const MOST_PEOPLE = 50;
const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random());

export function WalkInOrderModal({ tables, addTo, onClose, onPlaced }: {
  tables: TableSummary[];         // every table, to offer the free ones
  addTo: TableSummary | null;     // "Add items": more for this table in use; null: a new walk-in
  onClose: () => void;
  onPlaced: (order: PlacedOrder, where: string) => Promise<void>;
}) {
  const freeTables = tables.filter((table) => table.state === "free").map((table) => table.number);
  const [menu, setMenu] = useState<"loading" | "ready" | string>("loading");
  const [isTakeaway, setIsTakeaway] = useState(!addTo && freeTables.length === 0);
  const [tableNumber, setTableNumber] = useState<number | null>(addTo?.number ?? freeTables[0] ?? null);
  const [name, setName] = useState(addTo?.guests.split(", ")[0] ?? "");
  const [phone, setPhone] = useState("");
  const [peopleText, setPeopleText] = useState(addTo?.people ? String(addTo.people) : "");
  const [cart, setCart] = useState<Cart>({});
  const [searchText, setSearchText] = useState("");
  const [section, setSection] = useState("all");
  const [hasDiscount, setHasDiscount] = useState(false);
  const [discountText, setDiscountText] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const [key] = useState(newKey);

  useEffect(() => {
    let isOpen = true;
    loadWalkInMenu().then(() => isOpen && setMenu("ready"), (error) => isOpen && setMenu(problemMessage(error)));
    return () => { isOpen = false; };
  }, []);
  // the table just got guests on another screen: offer the next free one
  useEffect(() => {
    if (!addTo && !isTakeaway && tableNumber !== null && !freeTables.includes(tableNumber)) setTableNumber(freeTables[0] ?? null);
  }, [addTo, isTakeaway, tableNumber, freeTables.join()]); // eslint-disable-line react-hooks/exhaustive-deps

  const dishes = useMemo(() => (menu === "ready" ? (MENU as MenuItem[]).filter((item) => isServedNow(item.id)) : []), [menu]);
  const words = searchText.trim().toLowerCase();
  const shownDishes = dishes.filter((item) => (section === "all" || item.cat === section) && (!words || item.name.toLowerCase().includes(words)));
  const sections = (CATEGORIES as [string, string, string][]).filter(([id]) => dishes.some((item) => item.cat === id));

  // the cart, priced as the server will price it
  const lines = Object.entries(cart).map(([id, qty]) => ({ item: findItem(id) as MenuItem | undefined, id, qty })).filter((line) => line.item && line.qty > 0);
  const priceOf = (item: MenuItem) => priceNow(item) as number;
  const subtotal = lines.reduce((sum, line) => sum + priceOf(line.item!) * line.qty, 0);
  const percent = hasDiscount ? Number(discountText || 0) : 0;
  const percentIsValid = Number.isInteger(percent) && percent >= 0 && percent <= 100;
  const discount = percentIsValid ? Math.round(subtotal * percent / 100) : 0;
  const charges = chargesOn(subtotal - discount) as { serviceCharge: number; cgst: number; sgst: number };
  const total = subtotal - discount + charges.serviceCharge + charges.cgst + charges.sgst;

  const people = Number(peopleText);
  const peopleIsValid = Number.isInteger(people) && people >= 1 && people <= MOST_PEOPLE;
  const phoneDigits = phone.replace(/\D/g, "");
  const phoneIsValid = !phoneDigits || /^[6-9]\d{9}$/.test(phoneDigits);
  const where = isTakeaway ? "Takeaway" : tableNumber !== null ? tableLabel(tableNumber) : "";
  const whyNot = menu !== "ready" ? "The menu is loading."
    : !isTakeaway && tableNumber === null ? "Every table is busy. Choose Takeaway, or free a table first."
    : name.trim().length < 2 ? "Enter the guest's name."
    : !phoneIsValid ? "Enter a 10-digit mobile number, or leave it empty."
    : !isTakeaway && !peopleIsValid ? `Enter how many people (1 to ${MOST_PEOPLE}).`
    : !lines.length ? "Add at least one item."
    : !percentIsValid ? "Discount: a whole number from 0 to 100."
    : "";

  function change(item: MenuItem, by: number) {
    setCart((before) => {
      const next = { ...before, [item.id]: Math.max(0, Math.min((before[item.id] ?? 0) + by, item.dish ? before[item.dish] ?? 0 : mostYouCanOrder(item))) };
      if (!item.dish) for (const id of Object.keys(next)) if (id.startsWith(item.id + "~")) next[id] = Math.min(next[id], next[item.id]); // no more add-ons than dishes
      return Object.fromEntries(Object.entries(next).filter(([, qty]) => qty > 0));
    });
  }

  async function place() {
    if (isSaving || whyNot) { setProblem(whyNot); return; }
    setIsSaving(true);
    setProblem("");
    try {
      const placed = await placeWalkInOrder({
        takeaway: isTakeaway, table: isTakeaway ? null : tableNumber, addToTable: Boolean(addTo),
        name: name.trim(), phone: phoneDigits, people: isTakeaway ? (peopleIsValid ? people : null) : people,
        items: lines.map((line) => ({ id: line.id, qty: line.qty })), discountPercent: percent, key,
      });
      await onPlaced(placed, placed.table === 0 ? "Takeaway" : tableLabel(placed.table));
    } catch (error) {
      setProblem(problemMessage(error));
      setIsSaving(false);
    }
  }

  const stepper = (item: MenuItem, label: string) => {
    const qty = cart[item.id] ?? 0;
    const most = item.dish ? cart[item.dish] ?? 0 : mostYouCanOrder(item);
    return (
      <span className={styles["walk-in-stepper"]}>
        <button type="button" aria-label={`One less ${label}`} disabled={qty === 0} onClick={() => change(item, -1)}><Minus aria-hidden="true" /></button>
        <b aria-live="polite">{qty}</b>
        <button type="button" aria-label={`One more ${label}`} disabled={qty >= most} onClick={() => change(item, 1)}><Plus aria-hidden="true" /></button>
      </span>
    );
  };

  return (
    <AdminModal
      isWide
      title={addTo ? `Add items · ${tableLabel(addTo.number)}` : "New order"}
      subtitle={addTo ? "Another order for this table. Its KOT and BOT print as soon as it's placed." : "For walk-ins and bookings who don't scan the QR. The KOT and BOT print as soon as it's placed."}
      onClose={() => { if (!isSaving) onClose(); }}
      onSubmit={() => void place()}
      footer={
        <>
          <span className={styles["walk-in-footer-note"]} role={problem ? "alert" : undefined}>{problem || (lines.length ? whyNot || `${where} · ${rupees(total)}` : "")}</span>
          <AdminButton variant="secondary" onClick={onClose} disabled={isSaving}>Cancel</AdminButton>
          <AdminButton type="submit" disabled={isSaving || Boolean(whyNot)} title={whyNot || undefined}>
            {isSaving ? "Placing…" : lines.length ? `Place order · ${rupees(total)}` : "Place order"}
          </AdminButton>
        </>
      }
    >
      <div className={styles["walk-in-box"]}><div className={styles["walk-in"]}>
        {/* who and where */}
        <section className={styles["walk-in-guest"]} aria-label="Guest and table">
          {!addTo && (
            <div className={styles["walk-in-kind"]} role="radiogroup" aria-label="Dine-in or takeaway">
              {[false, true].map((takeaway) => (
                <button
                  key={String(takeaway)} type="button" role="radio" aria-checked={isTakeaway === takeaway}
                  className={isTakeaway === takeaway ? styles["walk-in-kind-on"] : ""}
                  onClick={() => { setIsTakeaway(takeaway); if (!takeaway && tableNumber === null) setTableNumber(freeTables[0] ?? null); }}
                >{takeaway ? "Takeaway" : "Dine-in"}</button>
              ))}
            </div>
          )}
          {!addTo && !isTakeaway && (
            freeTables.length ? (
              <FormField label="Table" htmlFor="walk-in-table" hint={`${freeTables.length} free. The first free one is picked for you.`}>
                <select id="walk-in-table" className={formInputClass} value={tableNumber ?? ""} onChange={(event) => setTableNumber(Number(event.target.value))}>
                  {freeTables.map((number) => <option key={number} value={number}>{tableLabel(number)}</option>)}
                </select>
              </FormField>
            ) : <p className={styles["walk-in-busy"]} role="alert">Every table is busy right now, so a dine-in order can't be placed. Choose Takeaway, or clear a table first.</p>
          )}
          <FormField label="Guest name" htmlFor="walk-in-name">
            <input id="walk-in-name" className={formInputClass} autoComplete="off" maxLength={40} value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Priya" />
          </FormField>
          <FormField label="Phone (optional)" htmlFor="walk-in-phone" error={phoneIsValid ? undefined : "Enter a 10-digit mobile number, or leave it empty."}>
            <input id="walk-in-phone" className={formInputClass} inputMode="numeric" autoComplete="off" maxLength={14} value={phone} onChange={(event) => setPhone(event.target.value.replace(/[^\d+ ]/g, ""))} />
          </FormField>
          {!isTakeaway && (
            <FormField label="People" htmlFor="walk-in-people">
              <input id="walk-in-people" className={formInputClass} inputMode="numeric" autoComplete="off" value={peopleText} onChange={(event) => setPeopleText(event.target.value.replace(/\D/g, "").slice(0, 2))} />
            </FormField>
          )}
        </section>

        {/* the menu */}
        <section className={styles["walk-in-menu"]} aria-label="Menu">
          <div className={styles["walk-in-menu-tools"]}>
            <label className={styles["walk-in-search"]}>
              <Search aria-hidden="true" />
              <span className="admin-visually-hidden">Search the menu</span>
              <input type="search" value={searchText} placeholder="Search the menu" onChange={(event) => setSearchText(event.target.value)} />
            </label>
            <PillSelect label="Menu section" value={section} onChange={setSection} options={[{ value: "all", label: "All sections" }, ...sections.map(([id, label]) => ({ value: id, label }))]} />
          </div>
          {menu === "loading" ? <p className={styles["walk-in-note"]} role="status">Loading the menu…</p>
            : menu !== "ready" ? <p className={styles["walk-in-busy"]} role="alert">{menu}</p>
            : (
              <ul className={styles["walk-in-dishes"]}>
                {shownDishes.length === 0 && <li className={styles["walk-in-note"]}>Nothing matches "{searchText.trim()}".</li>}
                {shownDishes.map((item) => {
                  const soldOut = isOutOfStock(item);
                  const addOns = (cart[item.id] ? addOnsFor(item) : []) as MenuItem[];
                  return (
                    <li key={item.id} className={cart[item.id] ? styles["walk-in-dish-chosen"] : ""}>
                      <div className={styles["walk-in-dish"]}>
                        <span className={styles["walk-in-dish-name"]}>{item.name}<small>{soldOut ? "Out of stock" : rupees(priceOf(item))}</small></span>
                        {soldOut ? null : stepper(item, item.name)}
                      </div>
                      {addOns.length > 0 && (
                        <ul className={styles["walk-in-add-ons"]} aria-label={`Add-ons for ${item.name}`}>
                          {addOns.map((addOn) => (
                            <li key={addOn.id}>
                              <span>+ {addOn.label} <small>{rupees(priceOf(addOn))}</small></span>
                              {stepper(addOn, addOn.name)}
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
        </section>

        {/* the bill */}
        <section className={styles["walk-in-bill"]} aria-label="This order">
          <h3>{where || "This order"}</h3>
          {lines.length === 0 ? <p className={styles["walk-in-note"]}>Nothing added yet. Tap + on the menu.</p> : (
            <ul className={styles["walk-in-lines"]}>
              {lines.map((line) => (
                <li key={line.id} className={line.item!.dish ? styles["walk-in-line-add-on"] : ""}>
                  <span>{line.qty} × {line.item!.dish ? `+ ${line.item!.label}` : line.item!.name}</span>
                  <span>{rupees(priceOf(line.item!) * line.qty)}</span>
                </li>
              ))}
            </ul>
          )}
          <div className={styles["walk-in-discount"]}>
            <ToggleSwitch isOn={hasDiscount} onChange={setHasDiscount} label="Give a discount" onText="Discount on" offText="No discount" />
            {hasDiscount && (
              <label className={styles["walk-in-discount-field"]}>
                <input className={formInputClass} inputMode="numeric" aria-label="Discount percent" value={discountText} placeholder="0" onChange={(event) => setDiscountText(event.target.value.replace(/\D/g, "").slice(0, 3))} />
                <span>% off</span>
              </label>
            )}
          </div>
          <dl className={styles["walk-in-sums"]}>
            <div><dt>Subtotal</dt><dd>{rupees(subtotal)}</dd></div>
            {discount > 0 && <div><dt>Discount {percent}%</dt><dd>− {rupees(discount)}</dd></div>}
            {charges.serviceCharge > 0 && <div><dt>Service charge 5%</dt><dd>{rupees(charges.serviceCharge)}</dd></div>}
            {charges.cgst > 0 && <div><dt>CGST 2.5%</dt><dd>{rupees(charges.cgst)}</dd></div>}
            {charges.sgst > 0 && <div><dt>SGST 2.5%</dt><dd>{rupees(charges.sgst)}</dd></div>}
            <div className={styles["walk-in-total"]}><dt>Total</dt><dd>{rupees(total)}</dd></div>
          </dl>
        </section>
      </div></div>
    </AdminModal>
  );
}
