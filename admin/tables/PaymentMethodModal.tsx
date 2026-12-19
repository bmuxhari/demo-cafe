/* "How did they pay?": UPI, Cash or Card marks the bill paid at once; Split asks how much went each way
   (e.g. a ₹300 bill: ₹200 by UPI and ₹100 in cash) and saves once the amounts add up to the bill.
   Used for one order, and for a whole table paying together (TableOrdersModal.tsx). */
import { useState } from "react";
import { BadgeIndianRupee, CreditCard, QrCode, Split, type LucideIcon } from "lucide-react";
import { AdminModal } from "../components/AdminModal";
import { AdminButton } from "../components/AdminButton";
import { rupees, type PaymentMethod, type PaymentSplit } from "../sample-data/sampleCafeHistory";
import styles from "./TableOrdersModal.module.css";

const METHODS: { method: PaymentMethod; label: string; Icon: LucideIcon; colourClass: string }[] = [
  { method: "UPI", label: "UPI", Icon: QrCode, colourClass: "payment-choice-upi" },
  { method: "Cash", label: "Cash", Icon: BadgeIndianRupee, colourClass: "payment-choice-cash" },
  { method: "Card", label: "Card", Icon: CreditCard, colourClass: "payment-choice-card" },
];

export function PaymentMethodModal({ title, amount, isSaving, onPay, onClose }: {
  title: string;            // e.g. "Bill No 124 · Table 1", or "Table 1 · 3 orders"
  amount: number;           // what is to be paid
  isSaving: boolean;
  onPay: (payments: PaymentSplit) => void;
  onClose: () => void;
}) {
  const [isSplitting, setIsSplitting] = useState(false);
  const [splitText, setSplitText] = useState<Record<PaymentMethod, string>>({ UPI: "", Cash: "", Card: "" });
  const splitAmounts = Object.fromEntries(METHODS.map(({ method }) => [method, Number(splitText[method] || 0)])) as Record<PaymentMethod, number>;
  const isWholeRupees = METHODS.every(({ method }) => Number.isInteger(splitAmounts[method]) && splitAmounts[method] >= 0);
  const entered = METHODS.reduce((total, { method }) => total + (isWholeRupees ? splitAmounts[method] : 0), 0);
  const left = amount - entered;
  const canSaveSplit = isWholeRupees && left === 0 && METHODS.filter(({ method }) => splitAmounts[method] > 0).length >= 1;

  function saveSplit() {
    if (!canSaveSplit || isSaving) return;
    onPay(Object.fromEntries(METHODS.filter(({ method }) => splitAmounts[method] > 0).map(({ method }) => [method, splitAmounts[method]])));
  }

  return (
    <AdminModal
      title="How did they pay?"
      subtitle={`${title} · ${rupees(amount)}`}
      onClose={() => { if (!isSaving) onClose(); }}
      onSubmit={isSplitting ? saveSplit : undefined}
      footer={isSplitting ? (
        <>
          <AdminButton variant="secondary" disabled={isSaving} onClick={() => setIsSplitting(false)}>Back</AdminButton>
          <AdminButton type="submit" disabled={!canSaveSplit || isSaving}>{isSaving ? "Saving…" : `Mark paid · ${rupees(amount)}`}</AdminButton>
        </>
      ) : <AdminButton variant="secondary" disabled={isSaving} onClick={onClose}>Cancel</AdminButton>}
    >
      {!isSplitting ? (
        <div className={styles["payment-choice-grid"]}>
          {METHODS.map(({ method, label, Icon, colourClass }) => (
            <button key={method} type="button" className={`${styles["payment-choice"]} ${styles[colourClass]}`} disabled={isSaving} onClick={() => onPay({ [method]: amount })}>
              <Icon aria-hidden="true" strokeWidth={1.8} />
              <span>{label}</span>
            </button>
          ))}
          <button type="button" className={`${styles["payment-choice"]} ${styles["payment-choice-split"]}`} disabled={isSaving} onClick={() => setIsSplitting(true)}>
            <Split aria-hidden="true" strokeWidth={1.8} />
            <span>Split</span>
          </button>
        </div>
      ) : (
        <div className={styles["payment-split"]}>
          {METHODS.map(({ method, label, Icon, colourClass }) => (
            <label key={method} className={`${styles["payment-split-row"]} ${styles[colourClass]}`}>
              <span className={styles["payment-split-method"]}><Icon aria-hidden="true" strokeWidth={1.8} />{label}</span>
              <span className={styles["payment-split-input"]}>
                <span aria-hidden="true">₹</span>
                <input
                  type="number" inputMode="numeric" min={0} step={1} placeholder="0" aria-label={`Paid by ${label}, in rupees`}
                  value={splitText[method]} disabled={isSaving}
                  onChange={(event) => setSplitText((text) => ({ ...text, [method]: event.target.value }))}
                />
              </span>
            </label>
          ))}
          <p className={`${styles["payment-split-left"]} ${left === 0 && isWholeRupees ? styles["payment-split-left-done"] : ""}`} role="status">
            {!isWholeRupees ? "Use whole rupees only." : left === 0 ? `Adds up to ${rupees(amount)}.` : left > 0 ? `${rupees(left)} still to pay.` : `${rupees(-left)} more than the bill.`}
          </p>
        </div>
      )}
    </AdminModal>
  );
}
