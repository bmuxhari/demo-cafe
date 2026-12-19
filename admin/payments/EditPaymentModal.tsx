/* "Edit payment" (admin > Payments > a paid bill > Edit): the owner or a manager changes how the bill was paid,
   e.g. saved as UPI but the guest really paid cash, or ₹200 UPI + ₹100 cash. It opens on the payment as it is now;
   a reason is a must, and the change becomes the bill's payment (044_payment-edits.sql keeps every change). */
import { useState } from "react";
import { BadgeIndianRupee, CreditCard, QrCode, Split, type LucideIcon } from "lucide-react";
import { AdminModal, FormField, formInputClass } from "../components/AdminModal";
import { AdminButton } from "../components/AdminButton";
import { dayAndTime, rupees, type HistoryOrder, type PaymentMethod, type PaymentSplit } from "../sample-data/sampleCafeHistory";
import { isSplitBill, paidAmounts, paidByLabel, paidByText, PAYMENT_EDIT_REASON_MAX, PAYMENT_EDIT_REASON_MIN } from "./usePaymentsData";
import tableStyles from "../tables/TableOrdersModal.module.css";
import styles from "./PaymentsPage.module.css";
import { tableLabel } from "../tables/tableLabel";

type Choice = PaymentMethod | "Split";
const METHODS: { method: PaymentMethod; Icon: LucideIcon; colourClass: string }[] = [
  { method: "UPI", Icon: QrCode, colourClass: "payment-choice-upi" },
  { method: "Cash", Icon: BadgeIndianRupee, colourClass: "payment-choice-cash" },
  { method: "Card", Icon: CreditCard, colourClass: "payment-choice-card" },
];
const sameSplit = (a: PaymentSplit, b: PaymentSplit) => METHODS.every(({ method }) => (a[method] ?? 0) === (b[method] ?? 0));

export function EditPaymentModal({ bill, isSaving, onSave, onClose }: {
  bill: HistoryOrder;
  isSaving: boolean;
  onSave: (payments: PaymentSplit, reason: string) => void;
  onClose: () => void;
}) {
  const now = paidAmounts(bill);
  const [choice, setChoice] = useState<Choice>(isSplitBill(bill) ? "Split" : bill.paymentMethod ?? "UPI");
  const [splitText, setSplitText] = useState<Record<PaymentMethod, string>>(
    Object.fromEntries(METHODS.map(({ method }) => [method, now[method] ? String(now[method]) : ""])) as Record<PaymentMethod, string>,
  );
  const [reason, setReason] = useState("");
  const [showError, setShowError] = useState(false);

  const splitAmounts = Object.fromEntries(METHODS.map(({ method }) => [method, Number(splitText[method] || 0)])) as Record<PaymentMethod, number>;
  const isWholeRupees = METHODS.every(({ method }) => Number.isInteger(splitAmounts[method]) && splitAmounts[method] >= 0);
  const left = bill.total - METHODS.reduce((total, { method }) => total + (isWholeRupees ? splitAmounts[method] : 0), 0);
  const newPayment: PaymentSplit = choice === "Split"
    ? Object.fromEntries(METHODS.filter(({ method }) => splitAmounts[method] > 0).map(({ method }) => [method, splitAmounts[method]]))
    : { [choice]: bill.total };
  const addsUp = choice !== "Split" || (isWholeRupees && left === 0 && Object.keys(newPayment).length > 0);
  const isChanged = !sameSplit(newPayment, now);
  const reasonLength = reason.trim().length;
  const isReasonValid = reasonLength >= PAYMENT_EDIT_REASON_MIN && reasonLength <= PAYMENT_EDIT_REASON_MAX;

  function save() {
    if (isSaving || !addsUp || !isChanged) return;
    if (!isReasonValid) { setShowError(true); return; }
    onSave(newPayment, reason.trim());
  }

  return (
    <AdminModal
      title="Edit payment"
      subtitle={`Bill #${bill.number} · ${tableLabel(bill.table)} · ${bill.customerName} · ${rupees(bill.total)}`}
      onClose={() => { if (!isSaving) onClose(); }}
      onSubmit={save}
      footer={
        <>
          <AdminButton variant="secondary" onClick={onClose} disabled={isSaving}>Cancel</AdminButton>
          <AdminButton type="submit" disabled={isSaving || !addsUp || !isChanged}>{isSaving ? "Saving…" : "Save change"}</AdminButton>
        </>
      }
    >
      <div className={styles["edit-payment-now"]}>
        <p><span>Paid now</span><b>{paidByLabel(bill)}{isSplitBill(bill) ? ` · ${paidByText(bill)}` : ` · ${rupees(bill.total)}`}</b></p>
        {bill.paymentEdit && (
          <p className={styles["edit-payment-last"]}>
            Last changed{bill.paymentEdit.by ? ` by ${bill.paymentEdit.by}` : ""}, {dayAndTime(bill.paymentEdit.at)}: "{bill.paymentEdit.reason}"
          </p>
        )}
      </div>

      <p className={styles["edit-payment-heading"]}>How did they really pay?</p>
      <div className={tableStyles["payment-choice-grid"]}>
        {[...METHODS.map(({ method, Icon, colourClass }) => ({ key: method as Choice, Icon, colourClass })), { key: "Split" as Choice, Icon: Split, colourClass: "payment-choice-split" }].map(({ key, Icon, colourClass }) => (
          <button
            key={key} type="button" aria-pressed={choice === key} disabled={isSaving} onClick={() => setChoice(key)}
            className={`${tableStyles["payment-choice"]} ${tableStyles[colourClass]} ${choice === key ? tableStyles["payment-choice-selected"] : ""}`}
          >
            <Icon aria-hidden="true" strokeWidth={1.8} />
            <span>{key}</span>
          </button>
        ))}
      </div>

      {choice === "Split" && (
        <div className={tableStyles["payment-split"]}>
          {METHODS.map(({ method, Icon, colourClass }) => (
            <label key={method} className={`${tableStyles["payment-split-row"]} ${tableStyles[colourClass]}`}>
              <span className={tableStyles["payment-split-method"]}><Icon aria-hidden="true" strokeWidth={1.8} />{method}</span>
              <span className={tableStyles["payment-split-input"]}>
                <span aria-hidden="true">₹</span>
                <input
                  type="number" inputMode="numeric" min={0} step={1} placeholder="0" aria-label={`Paid by ${method}, in rupees`}
                  value={splitText[method]} disabled={isSaving}
                  onChange={(event) => setSplitText((text) => ({ ...text, [method]: event.target.value }))}
                />
              </span>
            </label>
          ))}
          <p className={`${tableStyles["payment-split-left"]} ${left === 0 && isWholeRupees ? tableStyles["payment-split-left-done"] : ""}`} role="status">
            {!isWholeRupees ? "Use whole rupees only." : left === 0 ? `Adds up to ${rupees(bill.total)}.` : left > 0 ? `${rupees(left)} still to add.` : `${rupees(-left)} more than the bill.`}
          </p>
        </div>
      )}
      {addsUp && !isChanged && <p className={styles["edit-payment-same"]} role="status">This is how the bill is paid now. Pick the new way it was paid.</p>}

      <FormField
        label="Reason for the change"
        htmlFor="edit-payment-reason"
        hint={`Kept with the bill for the records. At least ${PAYMENT_EDIT_REASON_MIN} letters.`}
        error={showError && !isReasonValid ? (reasonLength > PAYMENT_EDIT_REASON_MAX ? `Please keep it under ${PAYMENT_EDIT_REASON_MAX} letters.` : "Please write why the payment is changing.") : undefined}
      >
        <textarea
          id="edit-payment-reason"
          className={`${formInputClass} ${styles["edit-payment-reason-input"]}`}
          rows={3}
          maxLength={PAYMENT_EDIT_REASON_MAX}
          value={reason}
          placeholder="e.g. Pressed UPI by mistake, the guest paid in cash"
          aria-invalid={showError && !isReasonValid}
          onChange={(event) => setReason(event.target.value)}
        />
      </FormField>
    </AdminModal>
  );
}
