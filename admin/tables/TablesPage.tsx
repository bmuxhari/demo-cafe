/* Tables, from Supabase: which tables are free or in use right now (from today's orders), clearing a table when
   guests leave, and each table's ordering link (orders.html?table=N), which goes on the QR sticker.
   A table's card shows only its number, state and customer; tapping one in use opens its orders (TableOrdersModal.tsx),
   where staff see each order, cancel or print it, and take payment for one order or the whole table.
   Fetched again every 10 seconds, so a new order or another device clearing a table shows up by itself. */
import { useEffect, useState } from "react";
import { Armchair, Copy, ExternalLink, Plus, Printer, QrCode, ReceiptIndianRupee, ReceiptText, ShoppingBag, Trash2, type LucideIcon } from "lucide-react";
import { StatCard, StatCardRow } from "../components/StatCard";
import { SectionCard } from "../components/SectionCard";
import { FilterPills } from "../components/FilterPills";
import { FilterBar, SortSelect } from "../components/FilterBar";
import { StatusPill } from "../components/StatusPill";
import { AdminButton } from "../components/AdminButton";
import { AdminModal, FormField, formInputClass } from "../components/AdminModal";
import { DataTable } from "../components/DataTable";
import { CustomerNameList } from "../components/CustomerName";
import { useAdminToast } from "../components/useAdminToast";
import { PageHeaderActions } from "../layout/PageHeaderActions";
import { problemMessage } from "../supabase/adminSupabaseRequests";
import { useSupabaseData } from "../supabase/useSupabaseData";
import { rupees } from "../sample-data/sampleCafeHistory";
import { addTables, clearTable, MAX_TABLES, nextTableNumbers, readTables, removeTable, summariseTables, summariseTakeaway, type TableState, type TableSummary, type TablesData } from "./useTablesData";
import { orderLinkFor } from "./tableQrCodes";
import { openTableQr } from "./tableQrSheet";
import { peopleText } from "./tablePeople";
import { TableOrdersModal } from "./TableOrdersModal";
import { WalkInOrderModal } from "./WalkInOrderModal";
import { isTakeaway, tableLabel } from "./tableLabel";
import styles from "./TablesPage.module.css";

const REFRESH_EVERY_MS = 10_000;

type TableFilterKey = "all" | "in-use" | "free";
type SortKey = "number" | "longest" | "amount-high";
const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "number", label: "Table number" }, { value: "longest", label: "Longest seated" }, { value: "amount-high", label: "Highest bill" },
];
const SORT_TABLES: Record<SortKey, (a: TableSummary, b: TableSummary) => number> = {
  number: () => 0, // by number whenever two tables are level
  longest: (a, b) => Number(!a.seatedAt) - Number(!b.seatedAt) || (a.seatedAt ?? 0) - (b.seatedAt ?? 0), // free tables last
  "amount-high": (a, b) => b.total - a.total,
};

const TABLE_STATE_TEXT: Record<TableState, { label: string; tone: "grey" | "orange" | "sage" }> = {
  free: { label: "Free", tone: "grey" },
  "in-use": { label: "In use", tone: "orange" },
};

/* the buttons in one cell of the ordering-links table (QR, Download, Link or Remove) */
type LinkAction = { label: string; title: string; Icon: LucideIcon; onClick: () => void; isRemove?: boolean };
function linkActions(actions: LinkAction[]) {
  return (
    <div className={styles["link-actions"]}>
      {actions.map(({ label, title, Icon, onClick, isRemove }) => (
        <AdminButton
          key={label} variant="secondary" isSmall Icon={Icon} title={title} aria-label={title} onClick={onClick}
          className={isRemove ? styles["link-action-remove"] : ""}
        >
          <span className={styles["link-action-label"]}>{label}</span>
        </AdminButton>
      ))}
    </div>
  );
}

async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

export function TablesPage({ searchText }: { searchText: string }) {
  const { state, reload } = useSupabaseData(readTables, REFRESH_EVERY_MS, { onlyWhenChanged: true });
  if (state.status === "loading") return <p className={styles["tables-status-message"]} role="status">Loading tables…</p>;
  if (state.status === "problem") {
    return (
      <div className={styles["tables-status-message"]} role="alert">
        <p>We couldn't load the tables. {state.message}</p>
        <AdminButton variant="secondary" onClick={() => void reload()}>Try again</AdminButton>
      </div>
    );
  }
  return <TablesBoard data={state.data} isStale={state.isStale} reload={reload} searchText={searchText} />;
}

function TablesBoard({ data, isStale, reload, searchText }: { data: TablesData; isStale: boolean; reload: () => Promise<void>; searchText: string }) {
  const [activeFilter, setActiveFilter] = useState<TableFilterKey>("all");
  const [openTableNumber, setOpenTableNumber] = useState<number | null>(null); // the table whose bills are open
  const [sortKey, setSortKey] = useState<SortKey>("number");
  const [tableToClear, setTableToClear] = useState<TableSummary | null>(null);
  const [isClearing, setIsClearing] = useState(false);
  const [isAddingTables, setIsAddingTables] = useState(false);
  const [tableToRemove, setTableToRemove] = useState<TableSummary | null>(null);
  const [addCountText, setAddCountText] = useState("1");
  const [isSavingTables, setIsSavingTables] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [walkIn, setWalkIn] = useState<{ addTo: TableSummary | null } | null>(null); // New order, or Add items for a table
  const { toast, showToast } = useAdminToast();

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const tables = summariseTables(data);
  const TABLES = tables.length; // tables in use (removed ones left out)

  const words = searchText.trim().toLowerCase().replace(/^table\s+/, "");
  const matchesSearch = (table: TableSummary) => !words || String(table.number) === words || table.guests.toLowerCase().includes(words);
  const visibleTables = tables
    .filter((table) => activeFilter === "all" || (activeFilter === "free" ? table.state === "free" : table.state !== "free"))
    .filter(matchesSearch)
    .sort((a, b) => SORT_TABLES[sortKey](a, b) || a.number - b.number);
  const tablesInUse = tables.filter((table) => table.state !== "free");
  const takeaway = summariseTakeaway(data); // walk-in takeaways not paid yet, as one card
  const showsTakeaway = takeaway.state !== "free" && (activeFilter !== "free") && (!words || "takeaway".startsWith(words) || takeaway.guests.toLowerCase().includes(words));
  const openTable = [...tablesInUse, takeaway].find((table) => table.state !== "free" && table.number === openTableNumber); // always the latest orders

  // paid or cleared while its bills are open: close them for good, so they don't pop up again with the next guests
  useEffect(() => { if (openTableNumber !== null && !openTable) setOpenTableNumber(null); }, [openTableNumber, openTable]);

  async function clearChosenTable(table: TableSummary) {
    if (isClearing) return;
    setIsClearing(true);
    try {
      await clearTable(table.number);
      await reload();
      setTableToClear(null);
      showToast(isTakeaway(table.number) ? "Takeaway cleared" : `Table ${table.number} is free now`);
    } catch (problem) {
      showToast(problemMessage(problem), "error");
    } finally {
      setIsClearing(false);
    }
  }
  async function copyLink(table: number) {
    showToast((await copyText(orderLinkFor(table))) ? `Table ${table} link copied` : "Couldn't copy. Select the link and copy it.");
  }

  /* Add tables / Remove a table. No table is ever renumbered, so every printed QR sticker keeps pointing at the right
     table: a removed number stays free, and "Add" gives removed numbers back first, then new ones. */
  const roomForMore = MAX_TABLES - data.tableCount + data.removedTables.length;
  const addCount = Number(addCountText);
  const addCountIsValid = Number.isInteger(addCount) && addCount >= 1 && addCount <= roomForMore;
  const numbersToAdd = addCountIsValid ? nextTableNumbers(data, addCount) : [];
  const listTables = (numbers: number[]) => numbers.length === 1 ? `Table ${numbers[0]}`
    : `Tables ${numbers.slice(0, -1).join(", ")} and ${numbers[numbers.length - 1]}`;
  const whyTableStays = (table: TableSummary) => TABLES <= 1 ? "The café needs at least one table."
    : table.state !== "free" ? `Table ${table.number} has guests or orders right now. Clear it first, then remove it.`
    : table.number !== data.tableCount && !data.canRemoveAnyTable ? "To remove a table that isn't the last one, run supabase/migrations/010_removed-tables.sql in the Supabase SQL Editor first."
    : "";

  async function saveAddTables() {
    if (isSavingTables || !addCountIsValid) return;
    setIsSavingTables(true);
    try {
      const added = await addTables(data, addCount);
      await reload();
      setIsAddingTables(false);
      showToast(`${listTables(added)} added. ${added.length === 1 ? "Its" : "Their"} link and QR are ready.`);
    } catch (problem) {
      showToast(problemMessage(problem), "error");
    } finally {
      setIsSavingTables(false);
    }
  }
  async function saveRemoveTable(table: TableSummary) {
    if (isSavingTables || whyTableStays(table)) return;
    setIsSavingTables(true);
    try {
      await removeTable(data, table.number);
      await reload();
      setTableToRemove(null);
      showToast(`Table ${table.number} removed`);
    } catch (problem) {
      showToast(problemMessage(problem), "error");
    } finally {
      setIsSavingTables(false);
    }
  }
  // QR codes open in a new tab: "print" is the A4 sticker sheet (Save as PDF), "view" is one large QR to test with a phone
  function showQr(tableNumbers: number[], mode: "print" | "view") {
    if (!openTableQr(tableNumbers, mode, data.stickerNote)) showToast("Your browser blocked the new tab. Allow pop-ups for this site and try again.");
  }

  return (
    <>
      <PageHeaderActions>
        <AdminButton Icon={ShoppingBag} onClick={() => setWalkIn({ addTo: null })}>New order</AdminButton>
        <AdminButton Icon={Printer} onClick={() => showQr(tables.map((table) => table.number), "print")}>Print QR stickers (PDF)</AdminButton>
        <AdminButton Icon={Plus} onClick={() => { setAddCountText("1"); setIsAddingTables(true); }}>Add table</AdminButton>
      </PageHeaderActions>

      <StatCardRow>
        <StatCard label="Tables in use" value={`${tablesInUse.length} of ${TABLES}`} Icon={Armchair} note={`${TABLES - tablesInUse.length} free right now`} />
        <StatCard label="Free tables" value={TABLES - tablesInUse.length} Icon={Armchair} note="Ready for the next guests" />
        <StatCard label="Orders at tables now" value={tablesInUse.reduce((sum, table) => sum + table.orders.length, 0)} Icon={ReceiptText} note="Since each table was last cleared" />
        <StatCard label="Ordered at tables now" value={rupees(tablesInUse.reduce((sum, table) => sum + table.total, 0))} Icon={ReceiptIndianRupee} note="Since each table was last cleared" />
      </StatCardRow>

      {isStale && <p className={styles["tables-stale-note"]} role="status">We can't reach the server right now, so the tables may be out of date. They will catch up by themselves.</p>}

      <SectionCard
        title="Tables right now"
        subtitle="A table is in use from its first order until everyone there has paid, or until you clear it."
        tools={
          <FilterPills
            groupLabel="Show tables"
            activeKey={activeFilter}
            onChange={setActiveFilter}
            options={[
              { key: "all", label: "All", count: TABLES },
              { key: "in-use", label: "In use", count: tablesInUse.length },
              { key: "free", label: "Free", count: TABLES - tablesInUse.length },
            ]}
          />
        }
      >
        <FilterBar
          searchText={searchText}
          isChanged={activeFilter !== "all" || sortKey !== "number"}
          onClear={() => { setActiveFilter("all"); setSortKey("number"); }}
          note={`${visibleTables.length} ${visibleTables.length === 1 ? "table" : "tables"}`}
        >
          <SortSelect value={sortKey} onChange={setSortKey} options={SORT_OPTIONS} />
        </FilterBar>
        {visibleTables.length === 0 && !showsTakeaway ? (
          <p className={styles["empty-tables-message"]}>{words ? `No table matches "${searchText.trim()}".` : "No tables here right now."}</p>
        ) : (
          <div className={styles["table-card-grid"]}>
            {showsTakeaway && (
              <button type="button" aria-haspopup="dialog" className={`${styles["table-card"]} ${styles["table-card-in-use"]}`} onClick={() => setOpenTableNumber(takeaway.number)}>
                <span className={styles["table-card-number"]}>Takeaway</span>
                <StatusPill tone="orange">{takeaway.orders.length} open</StatusPill>
                <span className={styles["table-card-guests"]}><CustomerNameList people={takeaway.orders} /></span>
              </button>
            )}
            {visibleTables.map((table) => (
              <button
                key={table.number} type="button" disabled={table.state === "free"} aria-haspopup="dialog"
                className={`${styles["table-card"]} ${styles[`table-card-${table.state}`]}`}
                onClick={() => setOpenTableNumber(table.number)}
              >
                <span className={styles["table-card-number"]}>Table {table.number}</span>
                <StatusPill tone={TABLE_STATE_TEXT[table.state].tone}>{TABLE_STATE_TEXT[table.state].label}</StatusPill>
                {table.state !== "free" && <span className={styles["table-card-guests"]}><CustomerNameList people={table.orders} /></span>}
                {table.state !== "free" && table.people !== null && <span className={styles["table-card-people"]}>{peopleText(table.people)}</span>}
              </button>
            ))}
          </div>
        )}
      </SectionCard>

      <div className={styles["section-gap"]} />

      <SectionCard title="Ordering links for QR stickers" subtitle="Each table has its own link. Customers scan it and the order comes in with the table number.">
        <DataTable
          caption="Ordering link for each table"
          rows={tables.filter(matchesSearch)}
          rowKey={(table) => String(table.number)}
          emptyMessage={words ? `No table matches "${searchText.trim()}".` : "No tables."}
          columns={[
            { key: "table", header: "Table", isMainColumn: true, render: (table) => <b>Table {table.number}</b> },
            // one kind of option per column, each with its heading; on smaller screens the buttons show as icons, named on hover
            {
              key: "qr", header: "QR", render: (table) => linkActions([
                { label: "View QR", title: `View the QR for table ${table.number}`, Icon: QrCode, onClick: () => showQr([table.number], "view") },
              ]),
            },
            {
              key: "download", header: "Download", render: (table) => linkActions([
                { label: "Sticker PDF", title: `Print or save the QR sticker for table ${table.number} as a PDF`, Icon: Printer, onClick: () => showQr([table.number], "print") },
              ]),
            },
            {
              key: "link", header: "Link", render: (table) => linkActions([
                { label: "Copy", title: `Copy the ordering link for table ${table.number}`, Icon: Copy, onClick: () => copyLink(table.number) },
                { label: "Open page", title: `Open the ordering page for table ${table.number}`, Icon: ExternalLink, onClick: () => window.open(orderLinkFor(table.number), "_blank", "noopener") },
              ]),
            },
            {
              key: "remove", header: "Remove", render: (table) => linkActions([
                { label: "Remove", title: `Remove table ${table.number}`, Icon: Trash2, onClick: () => setTableToRemove(table), isRemove: true },
              ]),
            },
          ]}
        />
      </SectionCard>

      {openTable && !tableToClear && !walkIn && (
        <TableOrdersModal
          table={openTable} now={now} showToast={showToast} onChanged={reload}
          onClose={() => setOpenTableNumber(null)}
          onClearTable={() => setTableToClear(openTable)}
          onAddItems={isTakeaway(openTable.number) ? undefined : () => setWalkIn({ addTo: openTable })}
        />
      )}
      {walkIn && (
        <WalkInOrderModal
          tables={tables} addTo={walkIn.addTo}
          onClose={() => setWalkIn(null)}
          onPlaced={async (order, where) => {
            await reload().catch(() => {});
            setWalkIn(null);
            showToast(`Bill No ${order.number} placed for ${where}. The KOT and BOT are printing.`);
          }}
        />
      )}
      {tableToClear && (
        <AdminModal
          title={`Clear ${tableLabel(tableToClear.number).toLowerCase()}?`}
          subtitle="Do this when the guests have left. The table shows as free again."
          onClose={() => { if (!isClearing) setTableToClear(null); }}
          footer={
            <>
              <AdminButton variant="secondary" onClick={() => setTableToClear(null)} disabled={isClearing}>Cancel</AdminButton>
              <AdminButton onClick={() => void clearChosenTable(tableToClear)} disabled={isClearing}>{isClearing ? "Clearing…" : "Clear table"}</AdminButton>
            </>
          }
        >
          <p>
            This table has {tableToClear.orders.length} {tableToClear.orders.length === 1 ? "order" : "orders"} ({rupees(tableToClear.total)}).
            They stay on Live orders and Payments; only the table shows as free.
          </p>
        </AdminModal>
      )}
      {isAddingTables && (
        <AdminModal
          title="Add tables"
          subtitle={`You have ${TABLES} ${TABLES === 1 ? "table" : "tables"}. ${data.removedTables.length ? "Removed table numbers come back first, then new ones." : "New ones get the next numbers."}`}
          onClose={() => { if (!isSavingTables) setIsAddingTables(false); }}
          onSubmit={() => void saveAddTables()}
          footer={
            <>
              <AdminButton variant="secondary" onClick={() => setIsAddingTables(false)} disabled={isSavingTables}>Cancel</AdminButton>
              <AdminButton type="submit" disabled={isSavingTables || !addCountIsValid}>
                {isSavingTables ? "Adding…" : addCountIsValid ? `Add ${addCount} ${addCount === 1 ? "table" : "tables"}` : "Add tables"}
              </AdminButton>
            </>
          }
        >
          {roomForMore < 1 ? (
            <p className={styles["clear-table-warning"]}>The café already has the most tables allowed ({MAX_TABLES}).</p>
          ) : (
            <FormField
              label="How many tables to add?" htmlFor="add-table-count"
              error={addCountText && !addCountIsValid ? `Enter a number from 1 to ${roomForMore}.` : undefined}
              hint={addCountIsValid ? `${listTables(numbersToAdd)} will be added. The ordering link and QR are made for you${numbersToAdd.some((n) => n <= data.tableCount) ? ", and an old sticker with that number works again" : ""}.` : undefined}
            >
              <input
                id="add-table-count" className={formInputClass} inputMode="numeric" autoComplete="off"
                value={addCountText} onChange={(event) => setAddCountText(event.target.value.replace(/[^\d]/g, "").slice(0, 3))}
                aria-invalid={Boolean(addCountText) && !addCountIsValid}
              />
            </FormField>
          )}
        </AdminModal>
      )}

      {tableToRemove && (() => {
        const whyStays = whyTableStays(tableToRemove);
        return (
          <AdminModal
            title={`Remove table ${tableToRemove.number}?`}
            subtitle="The other tables keep their numbers and QR stickers."
            onClose={() => { if (!isSavingTables) setTableToRemove(null); }}
            footer={
              <>
                <AdminButton variant="secondary" onClick={() => setTableToRemove(null)} disabled={isSavingTables}>{whyStays ? "Close" : "Cancel"}</AdminButton>
                {!whyStays && (
                  <AdminButton variant="danger" onClick={() => void saveRemoveTable(tableToRemove)} disabled={isSavingTables}>
                    {isSavingTables ? "Removing…" : `Remove table ${tableToRemove.number}`}
                  </AdminButton>
                )}
              </>
            }
          >
            {whyStays
              ? <p className={styles["clear-table-warning"]}>{whyStays}</p>
              : <p>Table {tableToRemove.number} is free. Once it's removed, its QR sticker stops working, so take the sticker off the table. "Add table" brings it back with the same number, and the same sticker works again.</p>}
          </AdminModal>
        );
      })()}
      {toast}
    </>
  );
}
