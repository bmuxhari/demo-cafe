/* Add or edit one menu item: 1 Item details, 2 Price, 3 Photo, 4 Availability, 5 Add-ons (every item except the
   add-ons themselves). Saved to Supabase by MenuPage, together with any add-on made or edited here. */
import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { ImageOff, ImageUp, Pencil, Plus, Trash2, X } from "lucide-react";
import { AdminModal, FormField, ModalSection, formInputClass, formTwoColumnClass } from "../components/AdminModal";
import { AdminButton } from "../components/AdminButton";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { StatusPill } from "../components/StatusPill";
import { rupees } from "../sample-data/sampleCafeHistory";
import { MenuPhotoEditor, photoReadyToEdit } from "./MenuPhotoEditor";
import {
  ADD_ON_CATEGORY_ID, NO_STOCK, STOCK_UNITS, idFromName, menuPhotoSrc, ordersLeftOf, stockAmountText, stockStateOf, stockUnitOf,
  type AddOnChanges, type AdminMenuItem, type ItemAddOn, type ItemStock, type MenuCategory, type StockUnit,
} from "./useMenuData";
import styles from "./MenuPage.module.css";

type MenuItemModalProps = {
  item: AdminMenuItem | null; // null = a new item
  categories: MenuCategory[];
  allItems: AdminMenuItem[];  // the whole menu: the add-ons to pick from, and how many products use each
  addOnDefaultsByCategory: Record<string, string[]>; // the add-ons a new item starts with, by category
  existingIds: string[];
  isSaving: boolean;
  onSave: (item: AdminMenuItem, addOnChanges: AddOnChanges, newPhoto: Blob | null) => void;
  onClose: () => void;
  onRemove?: () => void;      // existing items only: closes this popup and asks "Remove …?"
};
type FieldErrors = Partial<Record<"name" | "price" | "stockLeft" | "stockPerOrder" | "stockLowAt", string>>;
/* Stock amounts as typed: up to 3 decimals for L, kg, g, mg; whole numbers for pieces and packets */
const STOCK_STATE_PILLS = {
  "in-stock": { tone: "green", text: "In stock" },
  "low-stock": { tone: "orange", text: "Low stock" },
  "out-of-stock": { tone: "red", text: "Out of stock" },
} as const;
const amountTyped = (text: string) => text.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1"); // digits and one dot
function stockAmountProblem(text: string, unit: StockUnit, { most, mustBeAboveZero }: { most: number; mustBeAboveZero: boolean }) {
  const choice = stockUnitOf(unit);
  if (!text.trim()) return "Enter a number.";
  if (choice.isWhole ? !/^\d+$/.test(text) : !/^\d+(\.\d{1,3})?$/.test(text)) {
    return choice.isWhole ? `Use a whole number of ${choice.many}, like 12.` : "Enter a number like 10 or 2.5 (up to 3 decimals).";
  }
  const amount = Number(text);
  if (mustBeAboveZero && amount <= 0) return "Must be more than 0.";
  if (amount > most) return `Must be ${most.toLocaleString("en-IN")} or less.`;
  return "";
}
/* The add-on being edited in place: its name, its price, whether the price is for every product,
   and whether every product in this item's category should get this add-on too */
type AddOnDraft = { addOnId: string; nameText: string; priceText: string; isForEveryProduct: boolean; isForWholeMenu: boolean; error: string };
type NewAddOnDraft = { nameText: string; priceText: string; error: string };

const addOnPriceProblem = (priceText: string) => {
  const price = Number(priceText);
  if (!priceText.trim()) return "Enter the price.";
  return Number.isInteger(price) && price >= 0 && price <= 20000 ? "" : "Enter a whole number of rupees, like 35.";
};
/* Enter in a small add-on field finishes that field's job instead of saving the whole item */
const onEnter = (action: () => void) => (event: KeyboardEvent<HTMLInputElement>) => {
  if (event.key === "Enter") { event.preventDefault(); action(); }
};

export function MenuItemModal({ item, categories, allItems, addOnDefaultsByCategory, existingIds, isSaving, onSave, onClose, onRemove }: MenuItemModalProps) {
  const startingAddOns = (forCategoryId: string): ItemAddOn[] => (addOnDefaultsByCategory[forCategoryId] ?? []).map((addOnId) => ({ addOnId, price: null }));
  const [name, setName] = useState(item?.name ?? "");
  const [categoryId, setCategoryId] = useState(item?.categoryId ?? categories[0]?.id ?? "");
  const [missingPhotoSrc, setMissingPhotoSrc] = useState(""); // the photo address that wasn't found
  // photo: the editor's photo while it is open, and the finished WebP (uploaded only on "Save changes")
  const [photoBeingEdited, setPhotoBeingEdited] = useState<string | null>(null);
  const [newPhoto, setNewPhoto] = useState<{ webp: Blob; previewLink: string } | null>(null);
  const [photoMessage, setPhotoMessage] = useState("");
  const photoFileInput = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState(item?.note ?? "");
  const [priceText, setPriceText] = useState(item ? String(item.price) : "");
  const [isAvailable, setIsAvailable] = useState(item?.isAvailable ?? true);
  const [hasAddOns, setHasAddOns] = useState(item?.hasAddOns ?? true);
  // stock (018_product-stock.sql), typed as text so a half-typed "2." stays as it is
  const startingStock = item?.stock ?? NO_STOCK;
  const [isStockTracked, setIsStockTracked] = useState(startingStock.isTracked);
  const [stockUnit, setStockUnit] = useState<StockUnit>(startingStock.unit);
  const [stockLeftText, setStockLeftText] = useState(startingStock.isTracked ? String(startingStock.left) : "");
  const [stockPerOrderText, setStockPerOrderText] = useState(String(startingStock.perOrder));
  const [stockLowAtText, setStockLowAtText] = useState(startingStock.isTracked ? String(startingStock.lowAt) : "");
  const [isAddOnSwitchForEveryProduct, setIsAddOnSwitchForEveryProduct] = useState(false); // ticked = the add-ons on/off goes to every product on save
  const [errors, setErrors] = useState<FieldErrors>({});
  // add-ons: this item's list, plus add-ons made or edited in this popup (all saved only on "Save changes")
  const [itemAddOns, setItemAddOns] = useState<ItemAddOn[]>(item?.addOns ?? startingAddOns(categoryId));
  const [createdAddOns, setCreatedAddOns] = useState<AddOnChanges["created"]>([]);
  const [editedAddOns, setEditedAddOns] = useState<Record<string, { name: string; everywherePrice: number | null }>>({});
  const [addOnDraft, setAddOnDraft] = useState<AddOnDraft | null>(null);
  const [newAddOnDraft, setNewAddOnDraft] = useState<NewAddOnDraft | null>(null);
  const [pickedAddOnId, setPickedAddOnId] = useState("");
  const [addOnMessage, setAddOnMessage] = useState("");
  const [addOnsForWholeMenu, setAddOnsForWholeMenu] = useState<string[]>([]); // add-on ids to add to every product on save

  const isAnAddOnItself = categoryId === ADD_ON_CATEGORY_ID;
  /* The other products on the whole menu (not add-ons) that don't have this add-on yet */
  /* The other products on the whole menu (not add-ons) whose add-ons switch is not set the way this one is */
  const productsWithOtherAddOnSwitch = allItems.filter((menuItem) => menuItem.categoryId !== ADD_ON_CATEGORY_ID && menuItem.id !== item?.id && menuItem.hasAddOns !== hasAddOns).length;
  const productsWithout = (addOnId: string) =>
    allItems.filter((menuItem) => menuItem.categoryId !== ADD_ON_CATEGORY_ID && menuItem.id !== item?.id && !menuItem.addOns.some((addOn) => addOn.addOnId === addOnId)).length;

  /* An add-on as it stands in this popup: name and usual price after any edit here */
  function addOnInfo(addOnId: string) {
    const created = createdAddOns.find((addOn) => addOn.id === addOnId);
    const onMenu = allItems.find((menuItem) => menuItem.id === addOnId);
    const edit = editedAddOns[addOnId];
    return {
      name: edit?.name ?? created?.name ?? onMenu?.name ?? addOnId,
      usualPrice: edit?.everywherePrice ?? created?.price ?? onMenu?.price ?? 0,
      isSoldOut: onMenu ? !onMenu.isAvailable : false,
      isNew: Boolean(created),
    };
  }
  /* How many products would have this add-on, counting this one as it is in the popup */
  const productsUsing = (addOnId: string) =>
    allItems.filter((menuItem) => menuItem.id !== item?.id && menuItem.addOns.some((addOn) => addOn.addOnId === addOnId)).length
    + (itemAddOns.some((addOn) => addOn.addOnId === addOnId) ? 1 : 0);
  const addOnsToPick = [...allItems.filter((menuItem) => menuItem.categoryId === ADD_ON_CATEGORY_ID).map((menuItem) => menuItem.id), ...createdAddOns.map((addOn) => addOn.id)]
    .filter((addOnId) => addOnId !== item?.id && !itemAddOns.some((addOn) => addOn.addOnId === addOnId));

  function changeCategory(nextCategoryId: string) {
    setCategoryId(nextCategoryId);
    if (!item) setItemAddOns(startingAddOns(nextCategoryId)); // a new item starts with its category's usual add-ons
  }

  function startEditing(row: ItemAddOn) {
    const info = addOnInfo(row.addOnId);
    setNewAddOnDraft(null);
    setAddOnMessage("");
    setAddOnDraft({ addOnId: row.addOnId, nameText: info.name, priceText: String(row.price ?? info.usualPrice), isForEveryProduct: false,
      isForWholeMenu: addOnsForWholeMenu.includes(row.addOnId), error: "" });
  }
  function finishEditing() {
    if (!addOnDraft) return;
    const nameText = addOnDraft.nameText.trim();
    const problem = nameText ? addOnPriceProblem(addOnDraft.priceText) : "Enter the add-on's name.";
    if (problem) return setAddOnDraft({ ...addOnDraft, error: problem });
    const price = Number(addOnDraft.priceText), info = addOnInfo(addOnDraft.addOnId), addOnId = addOnDraft.addOnId;
    if (info.isNew) {
      setCreatedAddOns((list) => list.map((addOn) => addOn.id === addOnId ? { ...addOn, name: nameText, price: addOnDraft.isForEveryProduct ? price : addOn.price } : addOn));
    } else if (nameText !== info.name || addOnDraft.isForEveryProduct) {
      setEditedAddOns((edits) => ({ ...edits, [addOnId]: { name: nameText, everywherePrice: addOnDraft.isForEveryProduct ? price : edits[addOnId]?.everywherePrice ?? null } }));
    }
    // every product: this one uses the usual price too. Only this product: its own price, unless it's the usual one anyway
    const ownPrice = addOnDraft.isForEveryProduct || price === info.usualPrice ? null : price;
    setItemAddOns((list) => list.map((addOn) => addOn.addOnId === addOnId ? { ...addOn, price: ownPrice } : addOn));
    // the rest of the category gets it on save (ticked), or not (unticked again)
    setAddOnsForWholeMenu((ids) => addOnDraft.isForWholeMenu ? [...new Set([...ids, addOnId])] : ids.filter((id) => id !== addOnId));
    setAddOnDraft(null);
  }
  function removeAddOn(addOnId: string) {
    setItemAddOns((list) => list.filter((addOn) => addOn.addOnId !== addOnId));
    setCreatedAddOns((list) => list.filter((addOn) => addOn.id !== addOnId)); // a new one taken off again is not made at all
    setAddOnsForWholeMenu((ids) => ids.filter((id) => id !== addOnId));
    if (addOnDraft?.addOnId === addOnId) setAddOnDraft(null);
  }
  function addPickedAddOn() {
    if (!pickedAddOnId) return;
    setItemAddOns((list) => [...list, { addOnId: pickedAddOnId, price: null }]);
    setPickedAddOnId("");
  }
  function createAddOn() {
    if (!newAddOnDraft) return;
    const nameText = newAddOnDraft.nameText.trim(), addOnId = idFromName(nameText);
    let problem = "";
    if (!nameText) problem = "Enter the add-on's name.";
    else if (!addOnId) problem = "Use some letters or numbers in the name.";
    else if (existingIds.includes(addOnId) || createdAddOns.some((addOn) => addOn.id === addOnId)) problem = `${nameText} is already on the menu. Choose it under "Add an add-on" instead.`;
    else problem = addOnPriceProblem(newAddOnDraft.priceText);
    if (problem) return setNewAddOnDraft({ ...newAddOnDraft, error: problem });
    setCreatedAddOns((list) => [...list, { id: addOnId, name: nameText, price: Number(newAddOnDraft.priceText) }]);
    setItemAddOns((list) => [...list, { addOnId, price: null }]);
    setNewAddOnDraft(null);
  }

  /* ---------- photo ---------- */
  const forgetLink = (link: string | null) => { if (link?.startsWith("blob:")) URL.revokeObjectURL(link); };
  // the photo links made in this popup are let go when it closes
  const linksToForget = useRef<string[]>([]);
  useEffect(() => () => linksToForget.current.forEach(forgetLink), []);

  async function pickPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ""; // so picking the same file again still works
    if (!file) return;
    setPhotoMessage("");
    if (!file.type.startsWith("image/")) { setPhotoMessage("Choose a photo (JPG, PNG or WebP)."); return; }
    if (file.size > 25 * 1024 * 1024) { setPhotoMessage("This photo is over 25 MB. Choose a smaller one."); return; }
    try {
      const link = await photoReadyToEdit(file);
      linksToForget.current.push(link);
      setPhotoBeingEdited(link);
    } catch (problem) {
      setPhotoMessage(problem instanceof Error ? problem.message : "This photo could not be opened.");
    }
  }
  function finishPhoto(webp: Blob) {
    const previewLink = URL.createObjectURL(webp);
    linksToForget.current.push(previewLink);
    setNewPhoto({ webp, previewLink });
    setPhotoBeingEdited(null);
    setPhotoMessage("");
  }

  /* ---------- stock ---------- */
  // the stock as typed, when every number is right (null while something is still wrong or half typed)
  const typedStock: ItemStock | null = !isStockTracked ? null
    : stockAmountProblem(stockLeftText, stockUnit, { most: 1000000, mustBeAboveZero: false }) || stockAmountProblem(stockPerOrderText, stockUnit, { most: 100000, mustBeAboveZero: true })
      || stockAmountProblem(stockLowAtText, stockUnit, { most: 1000000, mustBeAboveZero: false }) ? null
    : { isTracked: true, unit: stockUnit, left: Number(stockLeftText), perOrder: Number(stockPerOrderText), lowAt: Number(stockLowAtText) };
  // switched off: the numbers stay as they were, ready for when it is switched on again
  const stockToSave = (): ItemStock => typedStock ?? { ...startingStock, isTracked: false };
  const stockUnitChoice = stockUnitOf(stockUnit);

  function save() {
    const trimmedName = name.trim();
    const price = Number(priceText);
    const newId = idFromName(trimmedName);
    const nextErrors: FieldErrors = {};
    if (!trimmedName) nextErrors.name = "Enter the item's name.";
    else if (!item && !newId) nextErrors.name = "Use some letters or numbers in the name.";
    else if (!item && existingIds.includes(newId)) nextErrors.name = "An item with this name is already on the menu.";
    if (!priceText.trim()) nextErrors.price = "Enter the price.";
    else if (!Number.isInteger(price) || price < 1 || price > 20000) nextErrors.price = "Enter a whole number of rupees, like 220.";
    if (isStockTracked) {
      nextErrors.stockLeft = stockAmountProblem(stockLeftText, stockUnit, { most: 1000000, mustBeAboveZero: false }) || undefined;
      nextErrors.stockPerOrder = stockAmountProblem(stockPerOrderText, stockUnit, { most: 100000, mustBeAboveZero: true }) || undefined;
      nextErrors.stockLowAt = stockAmountProblem(stockLowAtText, stockUnit, { most: 1000000, mustBeAboveZero: false }) || undefined;
    }
    for (const key of Object.keys(nextErrors) as (keyof FieldErrors)[]) if (!nextErrors[key]) delete nextErrors[key];
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) {
      const firstProblem = (["name", "price", "stockLeft", "stockPerOrder", "stockLowAt"] as const).find((key) => nextErrors[key]);
      document.getElementById({ name: "menu-item-name", price: "menu-item-price", stockLeft: "menu-item-stock-left", stockPerOrder: "menu-item-stock-per-order", stockLowAt: "menu-item-stock-low-at" }[firstProblem!])?.focus();
      return;
    }
    if (photoBeingEdited) {
      setPhotoMessage("Finish the photo (Use this photo) or cancel it, then save.");
      return;
    }
    if (addOnDraft || newAddOnDraft) {
      setAddOnMessage("Finish the add-on you're working on (Done or Add), or cancel it, then save.");
      return;
    }
    if (isSaving) return;
    onSave(
      {
        id: item?.id ?? newId, name: trimmedName, productCode: item?.productCode ?? null, categoryId, note: note.trim(), price, photo: item?.photo ?? null, isAvailable, hasAddOns, stock: stockToSave(),
        addOns: isAnAddOnItself ? [] : itemAddOns, popularRank: item?.popularRank ?? null, sortOrder: item?.sortOrder ?? 0,
      },
      {
        created: isAnAddOnItself ? [] : createdAddOns,
        edited: Object.entries(editedAddOns).map(([id, edit]) => ({ id, name: edit.name, everywherePrice: edit.everywherePrice })),
        addedToEveryProduct: isAnAddOnItself ? [] : addOnsForWholeMenu,
        isAddOnSwitchForEveryProduct: !isAnAddOnItself && isAddOnSwitchForEveryProduct,
      },
      newPhoto?.webp ?? null,
    );
  }

  // the photo shown: a new one made here, else the saved one (a new item's is looked for at menu/<id>.jpg, like the site does)
  const savedPhotoSrc = menuPhotoSrc({ ...(item ?? { photo: null }), id: item?.id ?? idFromName(name) } as AdminMenuItem);
  const photoSrc = newPhoto?.previewLink ?? savedPhotoSrc;
  const hasPhoto = !photoSrc.startsWith("images/menu/.jpg") && missingPhotoSrc !== photoSrc;

  return (
    <AdminModal
      title={item ? `Edit ${item.name}` : "Add a menu item"}
      subtitle={item ? "Changes show on the customer site within 30 seconds." : "It goes at the end of the category you choose."}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          {onRemove && <AdminButton variant="danger" Icon={Trash2} onClick={onRemove} className={styles["menu-modal-remove-button"]}>Remove from menu</AdminButton>}
          <AdminButton variant="secondary" onClick={onClose}>Cancel</AdminButton>
          <AdminButton type="submit" disabled={isSaving}>{isSaving ? "Saving…" : item ? "Save changes" : "Add item"}</AdminButton>
        </>
      }
    >
      <ModalSection number={1} title="Item details">
        <div className={`${formTwoColumnClass} ${styles["menu-modal-field-row"]}`}>
          <FormField label="Name" htmlFor="menu-item-name" error={errors.name}>
            <input id="menu-item-name" className={formInputClass} value={name} onChange={(event) => setName(event.target.value)} aria-invalid={Boolean(errors.name)} autoComplete="off" />
          </FormField>
          <FormField label="Product ID" htmlFor="menu-item-product-code" hint={item ? "Made automatically. It never changes." : "Given automatically when you add the item."}>
            <input id="menu-item-product-code" className={formInputClass} value={item?.productCode ?? ""} placeholder={item ? "" : "SC-…"} readOnly disabled />
          </FormField>
        </div>
        <div className={`${formTwoColumnClass} ${styles["menu-modal-field-row"]}`}>
          <FormField label="Category" htmlFor="menu-item-category">
            <select id="menu-item-category" className={formInputClass} value={categoryId} onChange={(event) => changeCategory(event.target.value)}>
              {categories.map((category) => <option key={category.id} value={category.id}>{category.label}</option>)}
            </select>
          </FormField>
          <FormField label="Small note (optional)" htmlFor="menu-item-note" hint="Shown under the name, e.g. Chef special or 20 min.">
            <input id="menu-item-note" className={formInputClass} value={note} onChange={(event) => setNote(event.target.value)} maxLength={40} autoComplete="off" />
          </FormField>
        </div>
      </ModalSection>

      <ModalSection number={2} title="Price and stock">
        <FormField label="Price in rupees" htmlFor="menu-item-price" error={errors.price} hint="Before any offer or star reward.">
          <input id="menu-item-price" className={formInputClass} inputMode="numeric" value={priceText} onChange={(event) => setPriceText(event.target.value.replace(/[^\d]/g, ""))} aria-invalid={Boolean(errors.price)} autoComplete="off" />
        </FormField>

        <div className={styles["menu-modal-stock"]}>
          <ToggleSwitch isOn={isStockTracked} onChange={setIsStockTracked} label="Track stock for this item" onText="Stock tracked" offText="Stock not tracked" />
          {!isStockTracked ? (
            <p className={styles["menu-modal-add-on-empty"]}>Not tracked: you mark it Available or Sold out by hand.</p>
          ) : (
            <>
              <div className={`${formTwoColumnClass} ${styles["menu-modal-field-row"]}`}>
                <FormField label="Stock left" htmlFor="menu-item-stock-left" error={errors.stockLeft}>
                  <input id="menu-item-stock-left" className={formInputClass} inputMode={stockUnitChoice.isWhole ? "numeric" : "decimal"} value={stockLeftText} placeholder="e.g. 10"
                    onChange={(event) => setStockLeftText(amountTyped(event.target.value))} aria-invalid={Boolean(errors.stockLeft)} autoComplete="off" />
                </FormField>
                <FormField label="Unit" htmlFor="menu-item-stock-unit">
                  <select id="menu-item-stock-unit" className={formInputClass} value={stockUnit} onChange={(event) => setStockUnit(event.target.value as StockUnit)}>
                    {STOCK_UNITS.map((choice) => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
                  </select>
                </FormField>
              </div>
              <div className={`${formTwoColumnClass} ${styles["menu-modal-field-row"]}`}>
                <FormField label={`One order uses (${stockUnitChoice.short})`} htmlFor="menu-item-stock-per-order" error={errors.stockPerOrder} hint={`How much one ${name.trim() || "of this item"} takes.`}>
                  <input id="menu-item-stock-per-order" className={formInputClass} inputMode={stockUnitChoice.isWhole ? "numeric" : "decimal"} value={stockPerOrderText} placeholder="e.g. 1"
                    onChange={(event) => setStockPerOrderText(amountTyped(event.target.value))} aria-invalid={Boolean(errors.stockPerOrder)} autoComplete="off" />
                </FormField>
                <FormField label={`Low stock at (${stockUnitChoice.short})`} htmlFor="menu-item-stock-low-at" error={errors.stockLowAt} hint="At or below this, customers see “Only … left”.">
                  <input id="menu-item-stock-low-at" className={formInputClass} inputMode={stockUnitChoice.isWhole ? "numeric" : "decimal"} value={stockLowAtText} placeholder="e.g. 4"
                    onChange={(event) => setStockLowAtText(amountTyped(event.target.value))} aria-invalid={Boolean(errors.stockLowAt)} autoComplete="off" />
                </FormField>
              </div>
              {typedStock && (
                <div className={styles["menu-modal-stock-summary"]} aria-live="polite">
                  <StatusPill tone={STOCK_STATE_PILLS[stockStateOf(typedStock)!].tone}>{STOCK_STATE_PILLS[stockStateOf(typedStock)!].text}</StatusPill>
                  <p>
                    <b>{stockAmountText(typedStock.left, typedStock.unit)}</b> left: enough for <b>{ordersLeftOf(typedStock)} {ordersLeftOf(typedStock) === 1 ? "order" : "orders"}</b> ({stockAmountText(typedStock.perOrder, typedStock.unit)} each).
                    {" "}Low stock at {stockAmountText(typedStock.lowAt, typedStock.unit)}.
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      </ModalSection>

      <ModalSection number={3} title="Photo" note="Upload a JPG, PNG or WebP photo, then crop it and pick a filter. It is saved as a WebP photo when you save this item.">
        {photoBeingEdited ? (
          <MenuPhotoEditor src={photoBeingEdited} itemName={name.trim()} onDone={finishPhoto} onCancel={() => { setPhotoBeingEdited(null); setPhotoMessage(""); }} />
        ) : (
          <>
            <div className={styles["menu-modal-photo"]}>
              {hasPhoto
                ? <img key={photoSrc} src={photoSrc} alt={item ? `Photo of ${item.name}` : ""} onError={() => setMissingPhotoSrc(photoSrc)} />
                : <span><ImageOff aria-hidden="true" strokeWidth={1.8} />No photo yet</span>}
            </div>
            {newPhoto && <p className={styles["menu-modal-photo-new-note"]}>New photo. It goes on the site when you press {item ? "Save changes" : "Add item"}.</p>}
            <div className={styles["menu-modal-photo-buttons"]}>
              <AdminButton variant="secondary" isSmall Icon={ImageUp} onClick={() => photoFileInput.current?.click()}>{hasPhoto ? "Upload new photo" : "Upload photo"}</AdminButton>
              {hasPhoto && <AdminButton variant="secondary" isSmall Icon={Pencil} onClick={() => { setPhotoMessage(""); setPhotoBeingEdited(photoSrc); }}>Edit photo</AdminButton>}
              <input ref={photoFileInput} type="file" accept="image/jpeg,image/png,image/webp,image/*" hidden onChange={(event) => void pickPhoto(event)} />
            </div>
          </>
        )}
        {photoMessage && <p className={styles["menu-modal-add-on-error"]} role="alert">{photoMessage}</p>}
      </ModalSection>

      <ModalSection number={4} title="Availability" note="Turn this off when the kitchen runs out. Customers then see it as sold out.">
        <ToggleSwitch isOn={isAvailable} onChange={setIsAvailable} label="Available to order" onText="Available" offText="Sold out" />
      </ModalSection>

      {!isAnAddOnItself && (
        <ModalSection number={5} title="Add-ons" note="Extras customers can put on this item, like Whipped Cream. Each product has its own list.">
          <ToggleSwitch isOn={hasAddOns} onChange={setHasAddOns} label="Offer add-ons on this item" onText="Add-ons offered" offText="No add-ons" />
          <label className={styles["menu-modal-add-on-every-product-choice"]}>
            <input type="checkbox" checked={isAddOnSwitchForEveryProduct}
              onChange={(event) => setIsAddOnSwitchForEveryProduct(event.target.checked)} />
            <span>
              Turn add-ons {hasAddOns ? "on" : "off"} for every product
              <small>{!isAddOnSwitchForEveryProduct
                ? "Not ticked: only this product changes."
                : productsWithOtherAddOnSwitch === 0
                  ? `Every product already has add-ons ${hasAddOns ? "on" : "off"}, so nothing else changes.`
                  : `Add-ons turn ${hasAddOns ? "on" : "off"} on ${productsWithOtherAddOnSwitch} more products when you save.`}</small>
            </span>
          </label>

          {!hasAddOns ? (
            <p className={styles["menu-modal-add-on-empty"]}>Customers see no add-ons on this item. Its list is kept for when you turn this back on.</p>
          ) : (
            <>
              {itemAddOns.length ? (
                <ul className={styles["menu-modal-add-on-list"]} aria-label="Add-ons on this item">
                  {itemAddOns.map((row) => {
                    const info = addOnInfo(row.addOnId);
                    const isBeingEdited = addOnDraft?.addOnId === row.addOnId;
                    return (
                      <li key={row.addOnId} className={styles["menu-modal-add-on-row"]}>
                        {isBeingEdited && addOnDraft ? (
                          <div className={styles["menu-modal-add-on-editor"]}>
                            <div className={`${formTwoColumnClass} ${styles["menu-modal-add-on-editor-fields"]}`}>
                              <FormField label="Add-on name" htmlFor="menu-add-on-edit-name" hint="A new name shows on every product.">
                                <input id="menu-add-on-edit-name" className={formInputClass} value={addOnDraft.nameText} autoComplete="off" autoFocus
                                  onChange={(event) => setAddOnDraft({ ...addOnDraft, nameText: event.target.value, error: "" })} onKeyDown={onEnter(finishEditing)} />
                              </FormField>
                              <FormField label="Price in rupees" htmlFor="menu-add-on-edit-price">
                                <input id="menu-add-on-edit-price" className={formInputClass} inputMode="numeric" value={addOnDraft.priceText} autoComplete="off"
                                  onChange={(event) => setAddOnDraft({ ...addOnDraft, priceText: event.target.value.replace(/[^\d]/g, ""), error: "" })} onKeyDown={onEnter(finishEditing)} />
                              </FormField>
                            </div>
                            <label className={styles["menu-modal-add-on-every-product-choice"]}>
                              <input type="checkbox" checked={addOnDraft.isForEveryProduct} onChange={(event) => setAddOnDraft({ ...addOnDraft, isForEveryProduct: event.target.checked })} />
                              <span>
                                Apply this price to every product
                                <small>{addOnDraft.isForEveryProduct
                                  ? `All ${productsUsing(row.addOnId)} products with ${info.name} charge this price.`
                                  : "Not ticked: only this product charges this price."}</small>
                              </span>
                            </label>
                            <label className={styles["menu-modal-add-on-every-product-choice"]}>
                              <input type="checkbox" checked={addOnDraft.isForWholeMenu} disabled={productsWithout(row.addOnId) === 0}
                                onChange={(event) => setAddOnDraft({ ...addOnDraft, isForWholeMenu: event.target.checked })} />
                              <span>
                                Add this add-on to every product
                                <small>{productsWithout(row.addOnId) === 0
                                  ? `Every product already has ${info.name}.`
                                  : addOnDraft.isForWholeMenu
                                    ? `${productsWithout(row.addOnId)} more products get ${info.name} at its usual price.`
                                    : "Not ticked: only this product has it."}</small>
                              </span>
                            </label>
                            {addOnDraft.error && <p className={styles["menu-modal-add-on-error"]} role="alert">{addOnDraft.error}</p>}
                            <div className={styles["menu-modal-add-on-editor-buttons"]}>
                              <AdminButton variant="secondary" isSmall onClick={() => setAddOnDraft(null)}>Cancel</AdminButton>
                              <AdminButton isSmall onClick={finishEditing}>Done</AdminButton>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className={styles["menu-modal-add-on-details"]}>
                              <span className={styles["menu-modal-add-on-name"]}>{info.name}</span>
                              <span className={styles["menu-modal-add-on-price"]}>
                                +{rupees(row.price ?? info.usualPrice)}
                                {row.price !== null && <em className={styles["menu-modal-add-on-tag"]}>This product only</em>}
                                {addOnsForWholeMenu.includes(row.addOnId) && <em className={styles["menu-modal-add-on-tag"]}>Adding to every product</em>}
                                {info.isNew && <em className={styles["menu-modal-add-on-tag"]}>New</em>}
                                {info.isSoldOut && <em className={styles["menu-modal-add-on-tag"]}>Sold out</em>}
                              </span>
                            </div>
                            <div className={styles["menu-modal-add-on-row-buttons"]}>
                              <AdminButton variant="secondary" isSmall Icon={Pencil} onClick={() => startEditing(row)} aria-label={`Edit ${info.name}`}>Edit</AdminButton>
                              <AdminButton variant="secondary" isSmall Icon={X} onClick={() => removeAddOn(row.addOnId)} aria-label={`Remove ${info.name} from this item`}>Remove</AdminButton>
                            </div>
                          </>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className={styles["menu-modal-add-on-empty"]}>No add-ons on this item yet.</p>
              )}

              {addOnsToPick.length > 0 && (
                <div className={styles["menu-modal-add-on-pick-row"]}>
                  <FormField label="Add an add-on" htmlFor="menu-add-on-pick">
                    <select id="menu-add-on-pick" className={formInputClass} value={pickedAddOnId} onChange={(event) => setPickedAddOnId(event.target.value)}>
                      <option value="">Choose an add-on</option>
                      {addOnsToPick.map((addOnId) => { const info = addOnInfo(addOnId); return <option key={addOnId} value={addOnId}>{info.name} · {rupees(info.usualPrice)}</option>; })}
                    </select>
                  </FormField>
                  <AdminButton variant="secondary" isSmall Icon={Plus} onClick={addPickedAddOn} disabled={!pickedAddOnId}>Add</AdminButton>
                </div>
              )}

              {newAddOnDraft ? (
                <div className={styles["menu-modal-add-on-editor"]}>
                  <div className={`${formTwoColumnClass} ${styles["menu-modal-add-on-editor-fields"]}`}>
                    <FormField label="New add-on name" htmlFor="menu-add-on-new-name" hint="e.g. Extra Shot or Oat Milk">
                      <input id="menu-add-on-new-name" className={formInputClass} value={newAddOnDraft.nameText} autoComplete="off" autoFocus
                        onChange={(event) => setNewAddOnDraft({ ...newAddOnDraft, nameText: event.target.value, error: "" })} onKeyDown={onEnter(createAddOn)} />
                    </FormField>
                    <FormField label="Price in rupees" htmlFor="menu-add-on-new-price" hint="Its usual price on every product.">
                      <input id="menu-add-on-new-price" className={formInputClass} inputMode="numeric" value={newAddOnDraft.priceText} autoComplete="off"
                        onChange={(event) => setNewAddOnDraft({ ...newAddOnDraft, priceText: event.target.value.replace(/[^\d]/g, ""), error: "" })} onKeyDown={onEnter(createAddOn)} />
                    </FormField>
                  </div>
                  {newAddOnDraft.error && <p className={styles["menu-modal-add-on-error"]} role="alert">{newAddOnDraft.error}</p>}
                  <div className={styles["menu-modal-add-on-editor-buttons"]}>
                    <AdminButton variant="secondary" isSmall onClick={() => setNewAddOnDraft(null)}>Cancel</AdminButton>
                    <AdminButton isSmall Icon={Plus} onClick={createAddOn}>Create add-on</AdminButton>
                  </div>
                </div>
              ) : (
                <AdminButton variant="secondary" isSmall Icon={Plus} className={styles["menu-modal-add-on-create-button"]}
                  onClick={() => { setAddOnDraft(null); setAddOnMessage(""); setNewAddOnDraft({ nameText: "", priceText: "", error: "" }); }}>
                  Create a new add-on
                </AdminButton>
              )}
            </>
          )}
          {addOnMessage && <p className={styles["menu-modal-add-on-error"]} role="alert">{addOnMessage}</p>}
        </ModalSection>
      )}
    </AdminModal>
  );
}
