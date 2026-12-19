/* Menu & pricing, from Supabase: every item with its photo, price and an Available / Sold out switch;
   add, edit and remove items; and choose the 4 "Popular drinks" shown first on the home page.
   Owners and managers can change things; other staff can look. The site shows changes within 30 seconds. */
import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Coffee, ImageOff, LayoutGrid, Plus, Sparkles, CircleSlash } from "lucide-react";
import { StatCard, StatCardRow } from "../components/StatCard";
import { SectionCard } from "../components/SectionCard";
import { FilterPills } from "../components/FilterPills";
import { PillSelect } from "../components/PillSelect";
import { FilterBar, NAME_SORTS, SortSelect, compareNames } from "../components/FilterBar";
import { StatusPill } from "../components/StatusPill";
import { AdminButton } from "../components/AdminButton";
import { AdminModal, FormField, formInputClass } from "../components/AdminModal";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { useAdminToast } from "../components/useAdminToast";
import { PageHeaderActions } from "../layout/PageHeaderActions";
import { rupees } from "../sample-data/sampleCafeHistory";
import { canChangeMenu, useStaffMember } from "../supabase/useAdminSession";
import { problemMessage } from "../supabase/adminSupabaseRequests";
import {
  DRINK_CATEGORY_IDS, POPULAR_DRINK_SLOTS, removeMenuItem, saveMenuItem, savePopularDrinks, setMenuItemAvailability,
  isUploadedPhoto, menuPhotoSrc, stockAmountText, stockStateOf, useMenuData, type AddOnChanges, type AdminMenuItem, type MenuData,
} from "./useMenuData";
import { MenuItemModal } from "./MenuItemModal";
import styles from "./MenuPage.module.css";

type AvailabilityFilterKey = "all" | "available" | "sold-out";
type CheckFilterKey = "all" | "low-stock" | "out-of-stock" | "no-photo";
type SortKey = "menu" | "name-az" | "name-za" | "price-low" | "price-high";
const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "menu", label: "Menu order" }, ...NAME_SORTS, { value: "price-low", label: "Lowest price" }, { value: "price-high", label: "Highest price" },
];
const SORT_ITEMS: Record<SortKey, (a: AdminMenuItem, b: AdminMenuItem) => number> = {
  menu: () => 0, // as on the customer menu
  "name-az": (a, b) => compareNames(a.name, b.name),
  "name-za": (a, b) => compareNames(b.name, a.name),
  "price-low": (a, b) => a.price - b.price,
  "price-high": (a, b) => b.price - a.price,
};

/* Which items have no photo file yet. Asked only once "No photo" is chosen: an uploaded photo is always there, but a file
   under images/menu may not be. null while checking. */
function useItemsWithoutPhoto(items: AdminMenuItem[], isWanted: boolean) {
  const [missingSrcs, setMissingSrcs] = useState<Set<string> | null>(null);
  const addresses = items.filter((item) => !isUploadedPhoto(item.photo)).map(menuPhotoSrc).join("\n");
  useEffect(() => {
    if (!isWanted) return;
    let isCurrent = true;
    const isMissing = async (src: string) => {
      try { const answer = await fetch(src, { method: "HEAD" }); return !answer.ok || !answer.headers.get("content-type")?.startsWith("image/"); }
      catch { return false; } // no internet: we can't tell
    };
    void Promise.all(addresses.split("\n").filter(Boolean).map(async (src) => ((await isMissing(src)) ? [src] : [])))
      .then((found) => { if (isCurrent) setMissingSrcs(new Set(found.flat())); });
    return () => { isCurrent = false; };
  }, [isWanted, addresses]);
  return missingSrcs && ((item: AdminMenuItem) => missingSrcs.has(menuPhotoSrc(item)));
}

export function MenuPage({ searchText }: { searchText: string }) {
  const { state, reload } = useMenuData();
  if (state.status === "loading") return <p className={styles["menu-status-message"]} role="status">Loading the menu…</p>;
  if (state.status === "problem") {
    return (
      <div className={styles["menu-status-message"]} role="alert">
        <p>We couldn't load the menu. {state.message}</p>
        <AdminButton variant="secondary" onClick={() => void reload()}>Try again</AdminButton>
      </div>
    );
  }
  return <MenuEditor menu={state.menu} reload={reload} searchText={searchText} />;
}

/* The photo the customer sees. If the file isn't there, it says so instead of showing a broken picture. */
function MenuItemPhoto({ item, className }: { item: AdminMenuItem; className: string }) {
  const [missingSrc, setMissingSrc] = useState(""); // remembered by address, so a newly uploaded photo shows straight away
  const src = menuPhotoSrc(item);
  if (missingSrc === src) return <span className={styles["menu-item-no-photo"]}><ImageOff aria-hidden="true" strokeWidth={1.8} />No photo yet</span>;
  return <img src={src} alt="" loading="lazy" className={className} onError={() => setMissingSrc(src)} />;
}

/* On the card photo: Sold out, stock (018_product-stock.sql) when it is tracked and low or out, and the small note */
function MenuItemPhotoTags({ item }: { item: AdminMenuItem }) {
  const stockState = stockStateOf(item.stock);
  return (
    <span className={styles["menu-item-photo-tags"]}>
      {!item.isAvailable && <StatusPill tone="red">Sold out</StatusPill>}
      {stockState === "out-of-stock" && <StatusPill tone="red">Out of stock</StatusPill>}
      {stockState === "low-stock" && <StatusPill tone="orange">Low stock · {stockAmountText(item.stock.left, item.stock.unit)}</StatusPill>}
      {item.note && <StatusPill tone="sage">{item.note}</StatusPill>}
    </span>
  );
}

function MenuEditor({ menu, reload, searchText }: { menu: MenuData; reload: () => Promise<void>; searchText: string }) {
  const { items, categories } = menu;
  const canEdit = canChangeMenu(useStaffMember());
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [availabilityFilter, setAvailabilityFilter] = useState<AvailabilityFilterKey>("all");
  const [checkFilter, setCheckFilter] = useState<CheckFilterKey>("all");
  const [sortKey, setSortKey] = useState<SortKey>("menu");
  const hasNoPhoto = useItemsWithoutPhoto(menu.items, checkFilter === "no-photo");
  const [itemBeingEdited, setItemBeingEdited] = useState<AdminMenuItem | "new" | null>(null);
  const [itemToRemove, setItemToRemove] = useState<AdminMenuItem | null>(null);
  const [popularSlotToChange, setPopularSlotToChange] = useState<number | null>(null);
  const [replacementDrinkId, setReplacementDrinkId] = useState("");
  const [busyKey, setBusyKey] = useState(""); // what is being saved right now, so it can't be pressed twice
  const { toast, showToast } = useAdminToast();

  const categoryLabel = (categoryId: string) => categories.find((category) => category.id === categoryId)?.label ?? categoryId;
  const words = searchText.trim().toLowerCase();
  const itemsInCategory = items
    .filter((item) => categoryFilter === "all" || item.categoryId === categoryFilter)
    .filter((item) => checkFilter === "all" || (checkFilter === "no-photo" ? hasNoPhoto?.(item) : stockStateOf(item.stock) === checkFilter));
  const countStock = (state: "low-stock" | "out-of-stock") => items.filter((item) => stockStateOf(item.stock) === state).length;
  const visibleItems = itemsInCategory
    .filter((item) => availabilityFilter === "all" || (availabilityFilter === "available") === item.isAvailable)
    .filter((item) => !words || item.name.toLowerCase().includes(words) || categoryLabel(item.categoryId).toLowerCase().includes(words))
    .sort((a, b) => SORT_ITEMS[sortKey](a, b));
  const soldOutCount = items.filter((item) => !item.isAvailable).length;
  const drinks = items.filter((item) => DRINK_CATEGORY_IDS.includes(item.categoryId));
  const popularIds = items.filter((item) => item.popularRank).sort((a, b) => a.popularRank! - b.popularRank!).map((item) => item.id);
  const popularSlots = Array.from({ length: Math.max(POPULAR_DRINK_SLOTS, popularIds.length) }, (_, slot) => popularIds[slot] ?? "");

  // Runs one save: shows the problem if it fails, otherwise the done message, then fetches the menu again
  async function runSave(key: string, save: () => Promise<void>, doneMessage: string) {
    if (busyKey) return false;
    setBusyKey(key);
    try {
      await save();
      await reload();
      showToast(doneMessage);
      return true;
    } catch (problem) {
      showToast(problemMessage(problem), "error");
      return false;
    } finally {
      setBusyKey("");
    }
  }

  async function saveItem(savedItem: AdminMenuItem, addOnChanges: AddOnChanges, newPhoto: Blob | null) {
    const isNew = itemBeingEdited === "new";
    const saved = await runSave(`item-${savedItem.id}`, () => saveMenuItem(savedItem, isNew, items, addOnChanges, newPhoto), isNew ? `${savedItem.name} added to the menu` : `${savedItem.name} saved`);
    if (saved) setItemBeingEdited(null);
  }
  function setAvailability(item: AdminMenuItem, isAvailable: boolean) {
    void runSave(`available-${item.id}`, () => setMenuItemAvailability(item.id, isAvailable), isAvailable ? `${item.name} is available again` : `${item.name} marked sold out`);
  }
  async function removeItem(item: AdminMenuItem) {
    const removed = await runSave(`remove-${item.id}`, () => removeMenuItem(item.id), `${item.name} removed from the menu`);
    if (removed) setItemToRemove(null);
  }
  function movePopular(slot: number, direction: -1 | 1) {
    const popular = [...popularIds];
    [popular[slot], popular[slot + direction]] = [popular[slot + direction], popular[slot]];
    void runSave("popular", () => savePopularDrinks(popular), "Popular drinks updated");
  }
  async function replacePopular() {
    if (popularSlotToChange === null || !replacementDrinkId) return;
    const popular = popularSlots.map((id, slot) => (slot === popularSlotToChange ? replacementDrinkId : id)).filter(Boolean);
    const saved = await runSave("popular", () => savePopularDrinks(popular), "Popular drinks updated");
    if (saved) setPopularSlotToChange(null);
  }

  return (
    <>
      {canEdit && (
        <PageHeaderActions>
          <AdminButton Icon={Plus} onClick={() => setItemBeingEdited("new")}>Add item</AdminButton>
        </PageHeaderActions>
      )}

      {!canEdit && <p className={styles["menu-read-only-note"]}>You can look at the menu here. Only the owner or a manager can change it.</p>}

      <StatCardRow>
        <StatCard label="Items on the menu" value={items.length} Icon={Coffee} note={`In ${categories.length} categories`} />
        <StatCard label="Sold out now" value={soldOutCount} Icon={CircleSlash} isHighlighted={soldOutCount > 0} note={soldOutCount ? "Customers can't order these" : "Everything can be ordered"} />
        <StatCard label="Chef specials" value={items.filter((item) => item.note === "Chef special").length} Icon={Sparkles} note="Marked on the customer menu" />
        <StatCard label="Categories" value={categories.length} Icon={LayoutGrid} note="Same order as the customer menu" />
      </StatCardRow>

      <SectionCard title="Popular drinks" subtitle={`These ${POPULAR_DRINK_SLOTS} show first on the home page, in this order. A sold-out one is skipped.`}>
        <ol className={styles["popular-drink-list"]}>
          {popularSlots.map((id, slot) => {
            const drink = items.find((item) => item.id === id);
            return (
              <li key={`${slot}-${id}`} className={styles["popular-drink-slot"]}>
                <span className={styles["popular-drink-number"]} aria-hidden="true">{slot + 1}</span>
                {drink ? <img src={menuPhotoSrc(drink)} alt="" className={styles["popular-drink-photo"]} loading="lazy" /> : <span className={styles["popular-drink-photo"]} />}
                <span className={styles["popular-drink-text"]}>
                  <b>{drink?.name ?? "Empty"}</b>
                  <span>{drink ? `${rupees(drink.price)}${drink.isAvailable ? "" : " · sold out"}` : "Choose a drink"}</span>
                </span>
                {canEdit && (
                  <span className={styles["popular-drink-tools"]}>
                    <button type="button" className={styles["popular-drink-move-button"]} aria-label={`Move ${drink?.name ?? "this slot"} up`} disabled={!drink || slot === 0 || Boolean(busyKey)} onClick={() => movePopular(slot, -1)}>
                      <ArrowUp aria-hidden="true" strokeWidth={1.8} />
                    </button>
                    <button type="button" className={styles["popular-drink-move-button"]} aria-label={`Move ${drink?.name ?? "this slot"} down`} disabled={!drink || slot >= popularIds.length - 1 || Boolean(busyKey)} onClick={() => movePopular(slot, 1)}>
                      <ArrowDown aria-hidden="true" strokeWidth={1.8} />
                    </button>
                    <AdminButton variant="secondary" isSmall onClick={() => { setPopularSlotToChange(slot); setReplacementDrinkId(id || drinks.find((candidate) => !popularIds.includes(candidate.id))?.id || ""); }}>
                      {drink ? "Change" : "Choose"}
                    </AdminButton>
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </SectionCard>

      <div className={styles["section-gap"]} />

      <SectionCard
        title="All menu items"
        subtitle={`${visibleItems.length} of ${items.length} items shown`}
        tools={
          <FilterPills
            groupLabel="Show items"
            activeKey={availabilityFilter}
            onChange={setAvailabilityFilter}
            options={[
              { key: "all", label: "All", count: itemsInCategory.length },
              { key: "available", label: "Available", count: itemsInCategory.filter((item) => item.isAvailable).length },
              { key: "sold-out", label: "Sold out", count: itemsInCategory.filter((item) => !item.isAvailable).length },
            ]}
          />
        }
      >
        <FilterBar
          searchText={searchText}
          isChanged={categoryFilter !== "all" || availabilityFilter !== "all" || checkFilter !== "all" || sortKey !== "menu"}
          onClear={() => { setCategoryFilter("all"); setAvailabilityFilter("all"); setCheckFilter("all"); setSortKey("menu"); }}
        >
          <PillSelect
            label="Category"
            value={categoryFilter}
            onChange={setCategoryFilter}
            options={[
              { value: "all", label: `All categories (${items.length})` },
              ...categories.map((category) => ({ value: category.id, label: `${category.label} (${items.filter((item) => item.categoryId === category.id).length})` })),
            ]}
          />
          <PillSelect
            label="Stock and photo"
            value={checkFilter}
            onChange={setCheckFilter}
            options={[
              { value: "all", label: "Any stock or photo" },
              { value: "low-stock", label: `Low stock (${countStock("low-stock")})` },
              { value: "out-of-stock", label: `Out of stock (${countStock("out-of-stock")})` },
              { value: "no-photo", label: "No photo" },
            ]}
          />
          <SortSelect value={sortKey} onChange={setSortKey} options={SORT_OPTIONS} />
        </FilterBar>
        {visibleItems.length === 0 ? (
          <p className={styles["empty-menu-message"]}>{words ? `No items match "${searchText.trim()}".` : checkFilter === "no-photo" ? (hasNoPhoto ? "Every item here has a photo." : "Checking the photos…") : "No items here."}</p>
        ) : (
          <ul className={styles["menu-item-grid"]}>
            {visibleItems.map((item) => (
              <li key={item.id} className={`${styles["menu-item-card"]} ${item.isAvailable ? "" : styles["menu-item-card-sold-out"]}`}>
                {/* Owners and managers click the photo to open Edit item; other staff only see it */}
                {canEdit ? (
                  <button type="button" className={`${styles["menu-item-photo-box"]} ${styles["menu-item-photo-edit-button"]}`}
                    onClick={() => setItemBeingEdited(item)} aria-label={`Edit ${item.name}`}>
                    <MenuItemPhoto item={item} className={styles["menu-item-photo"]} />
                    <MenuItemPhotoTags item={item} />
                  </button>
                ) : (
                  <div className={styles["menu-item-photo-box"]}>
                    <MenuItemPhoto item={item} className={styles["menu-item-photo"]} />
                    <MenuItemPhotoTags item={item} />
                  </div>
                )}
                <div className={styles["menu-item-body"]}>
                  <div className={styles["menu-item-title-row"]}>
                    <h3 className={styles["menu-item-name"]}>{item.name}</h3>
                  </div>
                  <p className={styles["menu-item-category"]}>{categoryLabel(item.categoryId)}</p>
                  <div className={styles["menu-item-bottom-row"]}>
                    <b className={styles["menu-item-price"]}>{rupees(item.price)}</b>
                    <ToggleSwitch
                      isOn={item.isAvailable}
                      onChange={(isOn) => setAvailability(item, isOn)}
                      label={`${item.name} available`}
                      onText="Available"
                      offText="Sold out"
                      isDisabled={!canEdit || busyKey === `available-${item.id}`}
                    />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      {itemBeingEdited && (
        <MenuItemModal
          item={itemBeingEdited === "new" ? null : itemBeingEdited}
          categories={categories}
          allItems={items}
          addOnDefaultsByCategory={menu.addOnDefaultsByCategory}
          existingIds={items.map((item) => item.id)}
          isSaving={Boolean(busyKey)}
          onSave={saveItem}
          onClose={() => setItemBeingEdited(null)}
          onRemove={itemBeingEdited === "new" ? undefined : () => { setItemToRemove(itemBeingEdited); setItemBeingEdited(null); }}
        />
      )}

      {itemToRemove && (
        <AdminModal
          title={`Remove ${itemToRemove.name}?`}
          subtitle="It disappears from the customer menu. Past orders keep it."
          onClose={() => setItemToRemove(null)}
          footer={
            <>
              <AdminButton variant="secondary" onClick={() => setItemToRemove(null)}>Cancel</AdminButton>
              <AdminButton variant="danger" disabled={Boolean(busyKey)} onClick={() => void removeItem(itemToRemove)}>{busyKey ? "Removing…" : "Remove"}</AdminButton>
            </>
          }
        >
          <p>If it's only out for today, mark it <b>Sold out</b> instead.</p>
        </AdminModal>
      )}

      {popularSlotToChange !== null && (
        <AdminModal
          title={`${popularSlots[popularSlotToChange] ? "Change" : "Choose"} popular drink ${popularSlotToChange + 1}`}
          onClose={() => setPopularSlotToChange(null)}
          onSubmit={() => void replacePopular()}
          footer={
            <>
              <AdminButton variant="secondary" onClick={() => setPopularSlotToChange(null)}>Cancel</AdminButton>
              <AdminButton type="submit" disabled={Boolean(busyKey)}>{busyKey ? "Saving…" : "Use this drink"}</AdminButton>
            </>
          }
        >
          <FormField label="Drink" htmlFor="popular-drink-choice">
            <select id="popular-drink-choice" className={formInputClass} value={replacementDrinkId} onChange={(event) => setReplacementDrinkId(event.target.value)}>
              {DRINK_CATEGORY_IDS.map((categoryId) => (
                <optgroup key={categoryId} label={categoryLabel(categoryId)}>
                  {drinks.filter((drink) => drink.categoryId === categoryId).map((drink) => (
                    <option key={drink.id} value={drink.id} disabled={popularIds.includes(drink.id) && drink.id !== popularSlots[popularSlotToChange]}>
                      {drink.name} · {rupees(drink.price)}{drink.isAvailable ? "" : " (sold out)"}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </FormField>
        </AdminModal>
      )}
      {toast}
    </>
  );
}
