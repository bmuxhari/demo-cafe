/* Offers, from Supabase: the ways customers save — bill offers (e.g. 5% off from ₹999) and the rewards
   (Reward 249, 499, 999 and 1999, each with its own stars, and the first-order offer; 040_rewards.sql).
   Owners and managers can change them; the customer site follows within 30 seconds. The numbers are this month's real orders. */
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown, Gift, Pencil, Percent, Plus, Star, TicketPercent, Trash2, X } from "lucide-react";
import { StatCard, StatCardRow } from "../components/StatCard";
import { SectionCard } from "../components/SectionCard";
import { DataTable } from "../components/DataTable";
import { RowActionsMenu } from "../components/RowActionsMenu";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { AdminButton } from "../components/AdminButton";
import { AdminModal, FormField, ModalSection, formInputClass, formTwoColumnClass } from "../components/AdminModal";
import { useAdminToast } from "../components/useAdminToast";
import { rupees } from "../sample-data/sampleCafeHistory";
import { canChangeMenu, useStaffMember } from "../supabase/useAdminSession";
import { problemMessage } from "../supabase/adminSupabaseRequests";
import {
  BIG_ORDER, FIRST_ORDER, isChoiceOffer, offerName, removeBillOffer, saveBillOffer, saveReward, setBillOfferOn, setRewardOn, useOffersData,
  type BillOffer, type MenuProduct, type MenuSection, type OffersData, type RewardPrize, type RewardRule,
} from "./useOffersData";
import styles from "./OffersPage.module.css";

const wholeNumberIn = (text: string, min: number, max: number) => {
  const value = Number(text);
  return text.trim() !== "" && Number.isInteger(value) && value >= min && value <= max ? value : null;
};
const months = (count: number) => (count === 1 ? "1 month" : `${count} months`);
/* "₹249 to ₹498", "₹1,999 or more" */
const rangeOf = (rule: RewardRule) => (rule.maxSpend == null ? `${rupees(rule.minSpend)} or more` : `${rupees(rule.minSpend)} to ${rupees(rule.maxSpend)}`);
const prizeLabels = (rule: RewardRule) => {
  const fixed = rule.prizes.find((prize) => prize.id !== null && prize.id === rule.fixedPrizeId);
  return (rule.prizes.map((prize) => prize.label).join(", ") || "nothing yet") + (fixed ? ` · always wins ${fixed.label}` : "");
};
/* what a reward gives, in one line */
function rewardGives(rule: RewardRule) {
  if (isChoiceOffer(rule.id)) return `${rule.percentOff}% off, or a spin: ${prizeLabels(rule)}`;
  const play = `${rule.play === "toss" ? "Coin toss" : "Spin"}: ${prizeLabels(rule)}`;
  return rule.spinMin != null ? `At ${rule.starsNeeded + 1}th order bill between ${rupees(rule.spinMin)} and ${rupees(4000)} and get flat ${rule.spinPercentOff || rule.percentOff}% off + spin: ${prizeLabels(rule)}` : play;
}

export function OffersPage() {
  const { state, reload } = useOffersData();
  if (state.status === "loading") return <p className={styles["offers-status-message"]} role="status">Loading offers…</p>;
  if (state.status === "problem") {
    return (
      <div className={styles["offers-status-message"]} role="alert">
        <p>We couldn't load the offers. {state.message}</p>
        <AdminButton variant="secondary" onClick={() => void reload()}>Try again</AdminButton>
      </div>
    );
  }
  return <OffersEditor offers={state.offers} reload={reload} />;
}

function OffersEditor({ offers, reload }: { offers: OffersData; reload: () => Promise<void> }) {
  const { billOffers, rewards, menuProducts, menuSections, ordersThisMonth } = offers;
  const canEdit = canChangeMenu(useStaffMember());
  const [offerBeingEdited, setOfferBeingEdited] = useState<BillOffer | "new" | null>(null);
  const [rewardBeingEdited, setRewardBeingEdited] = useState<RewardRule | null>(null);
  const [busyKey, setBusyKey] = useState(""); // what is being saved right now, so it can't be pressed twice
  const { toast, showToast } = useAdminToast();

  const sortedOffers = [...billOffers].sort((a, b) => a.minSpend - b.minSpend);
  const rewardOrders = ordersThisMonth.filter((order) => order.rewardRule);
  const starRewardOrders = rewardOrders.filter((order) => !isChoiceOffer(order.rewardRule ?? ""));
  const bigOrders = rewardOrders.filter((order) => order.rewardRule === BIG_ORDER).length;
  const itemRewards = starRewardOrders.filter((order) => order.rewardHasItem).length;

  // Runs one save: shows the problem if it fails, otherwise the done message, then fetches everything again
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
  async function saveOffer(offer: BillOffer) {
    if (await runSave("offer", () => saveBillOffer(offer), `${offer.percent}% off from ${rupees(offer.minSpend)} saved`)) setOfferBeingEdited(null);
  }

  return (
    <>
      {!canEdit && <p className={styles["offers-read-only-note"]}>You can look at the offers here. Only the owner or a manager can change them.</p>}

      <StatCardRow>
        <StatCard label="Discounts given" value={rupees(ordersThisMonth.reduce((sum, order) => sum + order.discount + order.drinkOff + order.dessertOff + (order.rewardHasItem ? order.rewardOff : 0), 0))} Icon={TicketPercent} note="This month: offers, and free items from rewards" />
        <StatCard label="Bill offers used" value={ordersThisMonth.filter((order) => order.percent > 0 && !order.usedReward).length} Icon={Percent} note="Orders this month" />
        <StatCard label="Rewards used" value={starRewardOrders.length} Icon={Star} note={`${itemRewards} free items, ${starRewardOrders.length - itemRewards} money off`} />
        <StatCard label="First and big order offers" value={rewardOrders.length - starRewardOrders.length} Icon={Gift} note={`Used this month: ${rewardOrders.length - starRewardOrders.length - bigOrders} first, ${bigOrders} big`} />
      </StatCardRow>

      <SectionCard
        title="Bill offers"
        subtitle="Money off when the order is big enough. Only the biggest offer that fits is given, and not on an order that uses a reward. On Saturday and Sunday, offers run from 11am to 4pm only."
        tools={canEdit && <AdminButton Icon={Plus} isSmall onClick={() => setOfferBeingEdited("new")}>Add offer</AdminButton>}
      >
        <DataTable
          caption="Bill offers"
          rows={sortedOffers}
          rowKey={(offer) => String(offer.id)}
          emptyMessage="No bill offers. Add one to give money off big orders."
          columns={[
            { key: "offer", header: "Offer", isMainColumn: true, render: (offer) => <b>{offer.percent}% off</b> },
            { key: "when", header: "When", canWrap: true, render: (offer) => `Order of ${rupees(offer.minSpend)} or more` },
            { key: "used", header: "Used this month", canWrap: true, render: (offer) => ordersThisMonth.filter((order) => !order.usedReward && order.percent === offer.percent).length },
            {
              key: "on", header: "On / off", render: (offer) => (
                <ToggleSwitch
                  isOn={offer.isOn} label={`${offer.percent}% off offer on`} onText="On" offText="Off"
                  isDisabled={!canEdit || busyKey === `offer-on-${offer.id}`}
                  onChange={(isOn) => void runSave(`offer-on-${offer.id}`, () => setBillOfferOn(offer.id!, isOn), `${offer.percent}% off turned ${isOn ? "on" : "off"}`)}
                />
              ),
            },
            {
              key: "actions", header: "", render: (offer) => canEdit && (
                <RowActionsMenu
                  menuLabel={`${offer.percent}% off offer actions`}
                  actions={[
                    { label: "Edit offer", Icon: Pencil, onSelect: () => setOfferBeingEdited(offer) },
                    { label: "Remove offer", Icon: Trash2, isDanger: true, onSelect: () => void runSave(`offer-remove-${offer.id}`, () => removeBillOffer(offer.id!), `${offer.percent}% off removed`) },
                  ]}
                />
              ),
            },
          ]}
        />
      </SectionCard>

      <div className={styles["offer-section-gap"]}>
        <SectionCard
          title="Rewards"
          subtitle="Each order earns one star, for the reward its size falls in (food and drink before any discount). With all its stars within the month, the next order in the same range gets a coin toss or a spin in the cart, before ordering. That order earns no star and gets no bill offer. Stars and rewards not used within the month are lost."
        >
          {rewards === null ? (
            <p className={styles["offer-rule-note"]}>The rewards aren't set up yet. Run supabase/migrations/040_rewards.sql in the Supabase SQL Editor, then open this page again.</p>
          ) : (
            <DataTable
              caption="Rewards"
              rows={rewards}
              rowKey={(rule) => rule.id}
              emptyMessage="No rewards."
              columns={[
                { key: "reward", header: "Reward", isMainColumn: true, render: (rule) => <span className={styles["reward-name-cell"]}><b>{offerName(rule)}</b><small>{rule.id === FIRST_ORDER ? `First order of ${rupees(rule.minSpend)} or more` : rule.id === BIG_ORDER ? `Every order of ${rupees(rule.minSpend)} or more` : `Orders of ${rangeOf(rule)}`}</small></span> },
                { key: "stars", header: "Stars", canWrap: true, render: (rule) => (isChoiceOffer(rule.id) ? "None needed" : `${rule.starsNeeded} within ${months(rule.validMonths)}`) },
                { key: "gives", header: "Gives", canWrap: true, render: (rule) => <span className={styles["reward-gives-cell"]}>{rewardGives(rule)}</span> },
                { key: "used", header: "Used this month", canWrap: true, render: (rule) => rewardOrders.filter((order) => order.rewardRule === rule.id).length },
                {
                  key: "on", header: "On / off", render: (rule) => (
                    <ToggleSwitch
                      isOn={rule.isOn} label={`${rule.name} on`} onText="On" offText="Off"
                      isDisabled={!canEdit || busyKey === `reward-on-${rule.id}`}
                      onChange={(isOn) => void runSave(`reward-on-${rule.id}`, () => setRewardOn(rule.id, isOn), `${offerName(rule)} turned ${isOn ? "on" : "off"}`)}
                    />
                  ),
                },
                { key: "actions", header: "", render: (rule) => canEdit && <AdminButton variant="secondary" Icon={Pencil} isSmall onClick={() => setRewardBeingEdited(rule)}>Edit</AdminButton> },
              ]}
            />
          )}
        </SectionCard>
      </div>

      {offerBeingEdited && (
        <BillOfferModal
          offer={offerBeingEdited === "new" ? null : offerBeingEdited}
          otherOffers={billOffers.filter((offer) => offerBeingEdited === "new" || offer.id !== offerBeingEdited.id)}
          isSaving={Boolean(busyKey)}
          onSave={(offer) => void saveOffer(offer)}
          onClose={() => setOfferBeingEdited(null)}
        />
      )}
      {rewardBeingEdited && (
        <RewardModal
          rule={rewardBeingEdited}
          menuProducts={menuProducts}
          menuSections={menuSections}
          reload={reload}
          isSaving={Boolean(busyKey)}
          onSave={async (rule) => { if (await runSave("reward", () => saveReward(rule, rewardBeingEdited), `${offerName(rule)} saved`)) setRewardBeingEdited(null); }}
          onClose={() => setRewardBeingEdited(null)}
        />
      )}
      {toast}
    </>
  );
}

function BillOfferModal({ offer, otherOffers, isSaving, onSave, onClose }: { offer: BillOffer | null; otherOffers: BillOffer[]; isSaving: boolean; onSave: (offer: BillOffer) => void; onClose: () => void }) {
  const [minSpendText, setMinSpendText] = useState(offer ? String(offer.minSpend) : "");
  const [percentText, setPercentText] = useState(offer ? String(offer.percent) : "");
  const [errors, setErrors] = useState<Partial<Record<"min" | "percent", string>>>({});

  function save() {
    const minSpend = wholeNumberIn(minSpendText, 100, 100_000);
    const percent = wholeNumberIn(percentText, 1, 50);
    const nextErrors: typeof errors = {};
    if (minSpend === null) nextErrors.min = "Enter an amount from ₹100 to ₹1,00,000.";
    else if (otherOffers.some((other) => other.minSpend === minSpend)) nextErrors.min = "There's already an offer from this amount.";
    if (percent === null) nextErrors.percent = "Enter a number from 1 to 50.";
    setErrors(nextErrors);
    if (nextErrors.min || nextErrors.percent) { document.getElementById(nextErrors.min ? "offer-min-spend" : "offer-percent")?.focus(); return; }
    if (isSaving) return;
    onSave({ id: offer?.id ?? null, minSpend: minSpend!, percent: percent!, isOn: offer?.isOn ?? true });
  }

  return (
    <AdminModal
      title={offer ? "Edit bill offer" : "Add a bill offer"}
      onClose={onClose}
      onSubmit={save}
      footer={<><AdminButton variant="secondary" onClick={onClose}>Cancel</AdminButton><AdminButton type="submit" disabled={isSaving}>{isSaving ? "Saving…" : offer ? "Save offer" : "Add offer"}</AdminButton></>}
    >
      <div className={formTwoColumnClass}>
        <FormField label="Order of at least (₹)" htmlFor="offer-min-spend" error={errors.min} hint="Before any discount.">
          <input id="offer-min-spend" className={formInputClass} inputMode="numeric" value={minSpendText} onChange={(event) => setMinSpendText(event.target.value.replace(/[^\d]/g, ""))} aria-invalid={Boolean(errors.min)} autoComplete="off" />
        </FormField>
        <FormField label="Money off (%)" htmlFor="offer-percent" error={errors.percent}>
          <input id="offer-percent" className={formInputClass} inputMode="numeric" value={percentText} onChange={(event) => setPercentText(event.target.value.replace(/[^\d]/g, ""))} aria-invalid={Boolean(errors.percent)} autoComplete="off" />
        </FormField>
      </div>
    </AdminModal>
  );
}

const MAX_TREAT_NAME = 40; // the database's limit (wheel_prizes.name)

/* A search box with a list of the products in Menu & pricing that are in stock. Only a product from the list can be chosen,
   so a prize can't be misspelt. Type to search; ↑ ↓ and Enter, or a tap, pick one. */
function TreatProductPicker({ inputId, products, picked, whyNot, hasError, onPick, onEnter }: {
  inputId: string;
  products: MenuProduct[];
  picked: MenuProduct | null;
  whyNot: (product: MenuProduct) => string; // why this product can't be added, e.g. "On the wheel"; "" = it can
  hasError: boolean;
  onPick: (product: MenuProduct | null) => void;
  onEnter: () => void; // Enter with the list closed: the same as pressing Add
}) {
  const [searchText, setSearchText] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const pickerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const words = searchText.toLowerCase().split(/\s+/).filter(Boolean);
  const found = picked ? products : products.filter((product) => words.every((word) => `${product.name} ${product.categoryName}`.toLowerCase().includes(word)));

  useEffect(() => { if (isOpen) listRef.current?.scrollIntoView({ block: "nearest" }); }, [isOpen]); // the popup scrolls: bring the list into view
  useEffect(() => { if (isOpen && activeIndex >= 0) listRef.current?.children[activeIndex]?.scrollIntoView({ block: "nearest" }); }, [isOpen, activeIndex]);

  // A click elsewhere closes the list, but only once that click is done: closing on blur would move the Add button
  // from under the pointer and the click would be lost.
  useEffect(() => {
    if (!isOpen) return;
    const closeOnOutsideClick = (event: MouseEvent) => { if (!pickerRef.current?.contains(event.target as Node)) setIsOpen(false); };
    document.addEventListener("click", closeOnOutsideClick);
    return () => document.removeEventListener("click", closeOnOutsideClick);
  }, [isOpen]);

  function open() { setIsOpen(true); setActiveIndex(-1); }
  function pick(product: MenuProduct) {
    if (whyNot(product)) return;
    onPick(product);
    setSearchText("");
    setIsOpen(false);
  }
  function move(step: 1 | -1) {
    if (!isOpen) { open(); return; }
    for (let index = activeIndex < 0 && step < 0 ? found.length - 1 : activeIndex + step; index >= 0 && index < found.length; index += step) {
      if (!whyNot(found[index])) { setActiveIndex(index); return; }
    }
  }
  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); move(event.key === "ArrowDown" ? 1 : -1); }
    else if (event.key === "Escape" && isOpen) { event.stopPropagation(); setIsOpen(false); } // closes the list, not the popup
    else if (event.key === "Tab") setIsOpen(false);
    else if (event.key === "Enter") {
      event.preventDefault(); // Enter must not save the whole popup
      if (!isOpen) { onEnter(); return; }
      const canPick = found.filter((product) => !whyNot(product));
      const choice = found[activeIndex] ?? (words.length && canPick.length === 1 ? canPick[0] : undefined);
      if (choice) pick(choice);
    }
  }

  return (
    <div ref={pickerRef} className={styles["treat-picker"]}>
      <input
        id={inputId} className={`${formInputClass} ${styles["treat-picker-input"]}`} type="text" autoComplete="off" placeholder="Search the menu"
        role="combobox" aria-expanded={isOpen} aria-controls={`${inputId}-list`} aria-autocomplete="list" aria-invalid={hasError}
        aria-activedescendant={isOpen && found[activeIndex] ? `${inputId}-${found[activeIndex].id}` : undefined}
        value={picked ? picked.name : searchText}
        onChange={(event) => { onPick(null); setSearchText(event.target.value); open(); }}
        onClick={() => { if (!isOpen) open(); }}
        onKeyDown={onKeyDown}
      />
      <ChevronDown className={styles["treat-picker-arrow"]} aria-hidden="true" strokeWidth={2} />
      {isOpen && (
        <ul ref={listRef} id={`${inputId}-list`} role="listbox" aria-label="Products from Menu & pricing" className={styles["treat-picker-list"]} onMouseDown={(event) => event.preventDefault()}>
          {found.map((product, index) => {
            const reason = whyNot(product);
            return (
              <li
                key={product.id} id={`${inputId}-${product.id}`} role="option" aria-selected={picked?.id === product.id} aria-disabled={Boolean(reason)}
                className={`${styles["treat-picker-option"]} ${index === activeIndex ? styles["treat-picker-option-active"] : ""}`}
                onClick={() => pick(product)}
              >
                <span>{product.name}</span><small>{reason || product.categoryName}</small>
              </li>
            );
          })}
          {found.length === 0 && <li className={styles["treat-picker-empty"]} role="option" aria-selected={false} aria-disabled="true">No product called "{searchText.trim()}" in stock. Check it in Menu & pricing.</li>}
        </ul>
      )}
    </div>
  );
}


const MAX_PRIZE_LABEL = 40; // the database's limit (reward_prizes.label)
type NewPrizeKind = "item" | "list" | "section" | "percent";
const NEW_PRIZE_KINDS: Record<NewPrizeKind, string> = {
  item: "An item, free",
  list: "The customer picks one item from a list",
  section: "The customer picks one item from a menu section",
  percent: "Money off the bill",
};
type RewardField = "name" | "min" | "max" | "stars" | "months" | "spinMin" | "percent" | "bonus" | "prizes" | "newPrize";

/* Editing one reward: who collects stars, what the reward is, and what its toss or spin can give */
function RewardModal({ rule, menuProducts, menuSections, reload, isSaving, onSave, onClose }: {
  rule: RewardRule; menuProducts: MenuProduct[]; menuSections: MenuSection[]; reload: () => Promise<void>; isSaving: boolean;
  onSave: (rule: RewardRule) => void; onClose: () => void;
}) {
  const isFirst = isChoiceOffer(rule.id); // the first or the big order offer: money off or a spin, no stars to collect
  const isBig = rule.id === BIG_ORDER;
  const [texts, setTexts] = useState({
    name: rule.name, min: String(rule.minSpend), max: rule.maxSpend == null ? "" : String(rule.maxSpend), stars: String(rule.starsNeeded),
    months: String(rule.validMonths), spinMin: rule.spinMin == null ? "" : String(rule.spinMin), percent: String(rule.percentOff),
    bonus: String(rule.spinPercentOff ?? 0),
  });
  const [play, setPlay] = useState(rule.play);
  const [isOn, setIsOn] = useState(rule.isOn);
  const [prizes, setPrizes] = useState<RewardPrize[]>(rule.prizes);
  const [fixed, setFixed] = useState<RewardPrize | null>(rule.prizes.find((prize) => prize.id !== null && prize.id === rule.fixedPrizeId) ?? null); // "Always win"
  const fixedAt = fixed ? prizes.indexOf(fixed) : -1; // -1: random (or the fixed one was removed)
  const [newKind, setNewKind] = useState<NewPrizeKind>("item"); // a toss or spin gives items only: money off is a setting of the reward
  const [newLabel, setNewLabel] = useState("");
  const [newProduct, setNewProduct] = useState<MenuProduct | null>(null);
  const [newList, setNewList] = useState<MenuProduct[]>([]);
  const [newSection, setNewSection] = useState(menuSections.find((section) => section.id === "desserts")?.id ?? menuSections[0]?.id ?? "");
  const [newPercent, setNewPercent] = useState("");
  const [errors, setErrors] = useState<Partial<Record<RewardField, string>>>({});

  // Menu & pricing as it is now: read when the popup opens and every 20 seconds, so new products and stock show by themselves
  useEffect(() => {
    void reload();
    const timer = setInterval(() => void reload(), 20_000);
    return () => clearInterval(timer);
  }, [reload]);
  const productsInStock = menuProducts.filter((product) => product.isInStock);
  const productName = (id: string) => menuProducts.find((product) => product.id === id)?.name ?? `${id} (deleted)`;
  const sectionName = (id: string | null) => menuSections.find((section) => section.id === id)?.name ?? id ?? "";
  // what a prize is, under its name
  const prizeDetail = (prize: RewardPrize) => prize.kind === "percent" ? `${prize.percent}% off the bill`
    : prize.kind === "item" ? (productName(prize.itemIds[0]) === prize.label ? "Free item" : `Free: ${productName(prize.itemIds[0])}`)
    : prize.categoryId ? `Customer picks any from ${sectionName(prize.categoryId)}` : `Customer picks: ${prize.itemIds.map(productName).join(", ")}`;
  // nothing in it is in stock: it isn't won until something is back
  const isOut = (prize: RewardPrize) => prize.kind !== "percent" && !menuProducts.some((product) => product.isInStock && (prize.categoryId ? product.categoryId === prize.categoryId : prize.itemIds.includes(product.id)));
  const typeNumber = (field: keyof typeof texts) => (event: { target: { value: string } }) => setTexts({ ...texts, [field]: event.target.value.replace(/[^\d]/g, "") });
  const numberInput = (field: keyof typeof texts, placeholder = "") => (
    <input id={`reward-${field}`} className={formInputClass} inputMode="numeric" value={texts[field]} placeholder={placeholder} onChange={typeNumber(field)} aria-invalid={Boolean(errors[field as RewardField])} autoComplete="off" />
  );

  function clearNewPrize() { setNewLabel(""); setNewProduct(null); setNewList([]); setNewPercent(""); }
  function addPrize() {
    const problem = (message: string) => { setErrors({ ...errors, newPrize: message }); document.getElementById("reward-new-label")?.focus(); };
    if (prizes.length >= 12) return problem("A reward can have up to 12 things to win.");
    const label = newLabel.trim();
    let prize: RewardPrize;
    if (newKind === "item") {
      if (!newProduct) return problem("Choose the item from the list.");
      prize = { id: null, kind: "item", label: label || newProduct.name, itemIds: [newProduct.id], categoryId: null, percent: null };
    } else if (newKind === "list") {
      if (newList.length < 2) return problem("Add at least 2 items for the customer to choose from.");
      if (!label) return problem("Give it a name the customer sees, like Croissant.");
      prize = { id: null, kind: "pick", label, itemIds: newList.map((product) => product.id), categoryId: null, percent: null };
    } else if (newKind === "section") {
      if (!newSection) return problem("Choose a menu section.");
      prize = { id: null, kind: "pick", label: label || sectionName(newSection), itemIds: [], categoryId: newSection, percent: null };
    } else {
      const percent = wholeNumberIn(newPercent, 1, 100);
      if (percent === null) return problem("Enter a number from 1 to 100.");
      prize = { id: null, kind: "percent", label: label || `${percent}% off`, itemIds: [], categoryId: null, percent };
    }
    if (prize.label.length > MAX_PRIZE_LABEL) return problem(`Keep the name to ${MAX_PRIZE_LABEL} letters.`);
    if (prizes.some((existing) => existing.label.toLowerCase() === prize.label.toLowerCase())) return problem(`There's already a "${prize.label}".`);
    setPrizes([...prizes, prize]);
    setErrors({ ...errors, newPrize: undefined, prizes: undefined });
    clearNewPrize();
  }

  function save() {
    const next: typeof errors = {};
    const name = texts.name.trim();
    const minSpend = wholeNumberIn(texts.min, 0, 1_000_000);
    const maxSpend = texts.max.trim() === "" ? null : wholeNumberIn(texts.max, 0, 1_000_000);
    const starsNeeded = isFirst ? 1 : wholeNumberIn(texts.stars, 1, 20);
    const validMonths = isFirst ? 1 : wholeNumberIn(texts.months, 1, 12);
    const spinMin = isFirst || texts.spinMin.trim() === "" ? null : wholeNumberIn(texts.spinMin, 0, 1_000_000);
    const percentOff = wholeNumberIn(texts.percent || "0", isFirst ? 1 : 0, 90);
    const spinPercentOff = isFirst ? 0 : wholeNumberIn(texts.bonus || "0", 0, 90);
    if (name.length < 2 || name.length > 40) next.name = "Enter a name of 2 to 40 letters.";
    if (minSpend === null) next.min = "Enter an amount from ₹0 to ₹10,00,000.";
    if (!isFirst && texts.max.trim() !== "" && (maxSpend === null || (minSpend !== null && maxSpend < minSpend))) next.max = "Enter an amount at least the From amount, or leave it empty.";
    if (starsNeeded === null) next.stars = "Enter a number from 1 to 20.";
    if (validMonths === null) next.months = "Enter a number from 1 to 12.";
    if (!isFirst && texts.spinMin.trim() !== "" && spinMin === null) next.spinMin = "Enter an amount, or leave it empty.";
    if (percentOff === null) next.percent = isFirst ? "Enter a number from 1 to 90." : "Enter a number from 0 to 90.";
    if (spinPercentOff === null) next.bonus = "Enter a number from 0 to 90.";
    if (!isFirst && play === "toss" && prizes.length !== 2) next.prizes = "A coin toss has two sides: keep exactly 2 things to win, or choose a spin.";
    else if (prizes.length < (isFirst ? 1 : 2)) next.prizes = isFirst ? "Add at least 1 thing to win." : "Add at least 2 things to win.";
    setErrors(next);
    const firstError = (["name", "min", "max", "stars", "months", "spinMin", "percent", "bonus"] as const).find((field) => next[field]);
    if (firstError) { document.getElementById(`reward-${firstError}`)?.focus(); return; }
    if (next.prizes) { document.getElementById("reward-new-label")?.focus(); return; }
    if (isSaving) return;
    onSave({ ...rule, name, minSpend: minSpend!, maxSpend: isFirst ? null : maxSpend, starsNeeded: starsNeeded!, validMonths: validMonths!, play: isFirst ? "spin" : play, spinMin, percentOff: percentOff!, spinPercentOff: spinPercentOff!, isOn, prizes, fixedAt: fixedAt < 0 ? null : fixedAt });
  }

  const listIds = new Set(newList.map((product) => product.id));
  return (
    <AdminModal
      title={isFirst ? offerName(rule) : `Edit ${rule.name}`}
      subtitle={isBig ? "Every order this big, any day (weekends during offer hours only): the customer chooses money off or a spin. It earns its star too. A ready Reward 1999 is used instead." : isFirst ? "A customer's first order, if it is big enough: they choose money off or a spin. It earns its star too." : "Changes count from the next order. Stars already collected stay."}
      onClose={onClose}
      onSubmit={save}
      footer={<><AdminButton variant="secondary" onClick={onClose}>Cancel</AdminButton><AdminButton type="submit" disabled={isSaving}>{isSaving ? "Saving…" : "Save reward"}</AdminButton></>}
    >
      <ModalSection number={1} title={isFirst ? "Which orders" : "Collecting stars"} note="Orders count by their food and drink total, before any discount.">
        <FormField label="Name the customer sees" htmlFor="reward-name" error={errors.name}>
          <input id="reward-name" className={formInputClass} value={texts.name} maxLength={40} onChange={(event) => setTexts({ ...texts, name: event.target.value })} aria-invalid={Boolean(errors.name)} autoComplete="off" />
        </FormField>
        {isFirst ? (
          <FormField label={isBig ? "Orders of at least (₹)" : "First order of at least (₹)"} htmlFor="reward-min" error={errors.min}>{numberInput("min")}</FormField>
        ) : (
          <>
            <div className={formTwoColumnClass}>
              <FormField label="Orders from (₹)" htmlFor="reward-min" error={errors.min}>{numberInput("min")}</FormField>
              <FormField label="Up to (₹)" htmlFor="reward-max" error={errors.max} hint="Leave empty for no top.">{numberInput("max", "No top")}</FormField>
            </div>
            <div className={formTwoColumnClass}>
              <FormField label="Stars for the reward" htmlFor="reward-stars" error={errors.stars} hint="One per order in this range.">{numberInput("stars")}</FormField>
              <FormField label="Valid for (months)" htmlFor="reward-months" error={errors.months} hint="From the first star. Then stars and the reward are lost.">{numberInput("months")}</FormField>
            </div>
          </>
        )}
        <ToggleSwitch isOn={isOn} onChange={setIsOn} label={`${texts.name || "Reward"} on`} onText="Reward is on" offText="Reward is off" />
      </ModalSection>

      <ModalSection number={2} title="The reward" note={isFirst ? undefined : "Used by the next order in the same range, after the stars. The toss or spin happens in the cart, once per reward."}>
        {isFirst ? (
          <FormField label="Money off choice (%)" htmlFor="reward-percent" error={errors.percent} hint="The customer chooses this, or a spin.">{numberInput("percent")}</FormField>
        ) : (
          <>
            <FormField label="How it's played" htmlFor="reward-play">
              <select id="reward-play" className={formInputClass} value={play} onChange={(event) => setPlay(event.target.value as "toss" | "spin")}>
                <option value="spin">Spin the wheel</option>
                <option value="toss">Coin toss (exactly 2 things to win)</option>
              </select>
            </FormField>
            <div className={formTwoColumnClass}>
              <FormField label="Toss or spin only from (₹)" htmlFor="reward-spinMin" error={errors.spinMin} hint="Smaller reward orders get the money off instead. Empty: always.">{numberInput("spinMin", "Always")}</FormField>
              <FormField label="Money off below that (%)" htmlFor="reward-percent" error={errors.percent}>{numberInput("percent")}</FormField>
            </div>
            {rule.canBonus && (
              <FormField label="Money off with the spin (%)" htmlFor="reward-bonus" error={errors.bonus} hint={`On reward orders${texts.spinMin ? ` from ₹${texts.spinMin}` : ""}, as well as the ${play === "toss" ? "toss" : "spin"}'s free item. 0: none.`}>{numberInput("bonus")}</FormField>
            )}
          </>
        )}
      </ModalSection>

      <ModalSection number={3} title="What it can give" note={`${fixedAt >= 0 ? `Every ${isFirst || play === "spin" ? "spin" : "toss"} lands on ${prizes[fixedAt].label}.` : "Each has the same chance."} Something out of stock isn't won until it's back. A customer who has won something keeps it, even if it's removed here.`}>
        <ul className={styles["prize-chip-list"]} aria-label="Things to win">
          {prizes.map((prize, index) => (
            <li key={prize.id ?? `new-${index}`} className={styles["reward-prize-chip"]}>
              <span><b>{prize.label}</b><small>{prizeDetail(prize)}</small></span>
              {isOut(prize) && <small className={styles["prize-out-of-stock-label"]}>Out of stock</small>}
              {index === fixedAt && <small className={styles["prize-always-label"]}>Always wins</small>}
              <button type="button" className={styles["prize-remove-button"]} aria-label={`Remove ${prize.label}`} onClick={() => setPrizes(prizes.filter((_, at) => at !== index))}>
                <X aria-hidden="true" strokeWidth={2} />
              </button>
            </li>
          ))}
        </ul>
        {errors.prizes && <p className={styles["reward-error"]} role="alert">{errors.prizes}</p>}
        {rule.canFix ? (
          <FormField label="Always win" htmlFor="reward-fixed" hint={fixedAt >= 0 ? `Every customer wins ${prizes[fixedAt].label}. If it's out of stock, it's random until it's back.` : "Random: every customer has the same chance of each."}>
            <select id="reward-fixed" className={formInputClass} value={fixedAt < 0 ? "" : String(fixedAt)} onChange={(event) => setFixed(event.target.value === "" ? null : prizes[Number(event.target.value)] ?? null)}>
              <option value="">Random</option>
              {prizes.map((prize, index) => <option key={prize.id ?? `new-${index}`} value={String(index)}>{prize.label}</option>)}
            </select>
          </FormField>
        ) : (
          <p className={styles["reward-error"]}>To choose a prize that always wins, run 042_reward-always-win.sql in Supabase.</p>
        )}
        <div className={styles["reward-add-box"]}>
          <div className={formTwoColumnClass}>
            <FormField label="Add" htmlFor="reward-new-kind">
              <select id="reward-new-kind" className={formInputClass} value={newKind} onChange={(event) => { setNewKind(event.target.value as NewPrizeKind); clearNewPrize(); setErrors({ ...errors, newPrize: undefined }); }}>
                {(Object.keys(NEW_PRIZE_KINDS) as NewPrizeKind[]).filter((kind) => kind !== "percent").map((kind) => <option key={kind} value={kind}>{NEW_PRIZE_KINDS[kind]}</option>)}
              </select>
            </FormField>
            <FormField label="Name on the wheel" htmlFor="reward-new-label" error={errors.newPrize} hint={newKind === "list" ? "Needed, like Croissant." : "Optional."}>
              <input id="reward-new-label" className={formInputClass} value={newLabel} maxLength={MAX_PRIZE_LABEL} onChange={(event) => setNewLabel(event.target.value)} autoComplete="off"
                placeholder={newKind === "item" ? newProduct?.name ?? "The item's name" : newKind === "section" ? sectionName(newSection) : newKind === "percent" ? `${newPercent || "50"}% off` : "Croissant"} />
            </FormField>
          </div>
          {newKind === "item" && (
            <FormField label="Item" htmlFor="reward-new-item">
              <TreatProductPicker inputId="reward-new-item" products={productsInStock} picked={newProduct} whyNot={() => ""} hasError={false} onEnter={addPrize} onPick={setNewProduct} />
            </FormField>
          )}
          {newKind === "list" && (
            <>
              <FormField label="Items to choose from" htmlFor="reward-new-list">
                <TreatProductPicker inputId="reward-new-list" products={productsInStock} picked={null} whyNot={(product) => (listIds.has(product.id) ? "Added" : "")} hasError={false} onEnter={addPrize}
                  onPick={(product) => { if (product && !listIds.has(product.id)) setNewList([...newList, product]); }} />
              </FormField>
              {newList.length > 0 && (
                <ul className={styles["prize-chip-list"]} aria-label="Items to choose from">
                  {newList.map((product) => <li key={product.id}>{product.name}<button type="button" className={styles["prize-remove-button"]} aria-label={`Take ${product.name} off the list`} onClick={() => setNewList(newList.filter((other) => other.id !== product.id))}><X aria-hidden="true" strokeWidth={2} /></button></li>)}
                </ul>
              )}
            </>
          )}
          {newKind === "section" && (
            <FormField label="Menu section" htmlFor="reward-new-section" hint="The customer chooses any item in it that is in stock.">
              <select id="reward-new-section" className={formInputClass} value={newSection} onChange={(event) => setNewSection(event.target.value)}>
                {menuSections.map((section) => <option key={section.id} value={section.id}>{section.name}</option>)}
              </select>
            </FormField>
          )}
          {newKind === "percent" && (
            <FormField label="Money off (%)" htmlFor="reward-new-percent">
              <input id="reward-new-percent" className={formInputClass} inputMode="numeric" value={newPercent} onChange={(event) => setNewPercent(event.target.value.replace(/[^\d]/g, ""))} autoComplete="off" />
            </FormField>
          )}
          <AdminButton variant="secondary" Icon={Plus} onClick={addPrize}>Add to the {isFirst || play === "spin" ? "wheel" : "coin"}</AdminButton>
        </div>
      </ModalSection>
    </AdminModal>
  );
}
