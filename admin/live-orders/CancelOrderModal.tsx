/* "Cancel order #212?": the owner or a manager writes why (an emergency, the guest had to leave), then cancels.
   Used on Live orders and Payments. The order stays in the records as cancelled; it is never deleted. */
import { useState } from "react";
import { AdminModal, FormField, formInputClass } from "../components/AdminModal";
import { AdminButton } from "../components/AdminButton";
import { CANCEL_REASON_MAX, CANCEL_REASON_MIN } from "./useLiveOrders";
import styles from "./CancelOrderModal.module.css";
import { tableLabel } from "../tables/tableLabel";

type OrderToCancel = { id: string; number: number; table: number; customerName: string; total: number; usedReward: boolean; freeDrinkName?: string | null; freeDessertName?: string | null; reward?: { name: string } | null };

export function CancelOrderModal({ order, isSaving, onCancelOrder, onClose }: {
  order: OrderToCancel;
  isSaving: boolean;
  onCancelOrder: (reason: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [showError, setShowError] = useState(false);
  const length = reason.trim().length;
  const isValid = length >= CANCEL_REASON_MIN && length <= CANCEL_REASON_MAX;
  const putBack = order.reward ? `the ${order.reward.name} reward (if its month hasn't ended)` : order.usedReward || order.freeDrinkName ? "the star reward" : "";

  function submit() {
    if (isSaving) return;
    if (!isValid) { setShowError(true); return; }
    onCancelOrder(reason.trim());
  }

  return (
    <AdminModal
      title={`Cancel order #${order.number}?`}
      subtitle={`${tableLabel(order.table)} · ${order.customerName} · ₹${order.total.toLocaleString("en-IN")}`}
      onClose={() => { if (!isSaving) onClose(); }}
      onSubmit={submit}
      footer={
        <>
          <AdminButton variant="secondary" onClick={onClose} disabled={isSaving}>Keep the order</AdminButton>
          <AdminButton variant="danger" type="submit" disabled={isSaving}>{isSaving ? "Cancelling…" : `Cancel order #${order.number}`}</AdminButton>
        </>
      }
    >
      <FormField
        label="Reason for cancelling"
        htmlFor="cancel-order-reason"
        hint={`Kept with the order for the records. At least ${CANCEL_REASON_MIN} letters.`}
        error={showError && !isValid ? (length > CANCEL_REASON_MAX ? `Please keep it under ${CANCEL_REASON_MAX} letters.` : "Please write why the order is cancelled.") : undefined}
      >
        <textarea
          id="cancel-order-reason"
          className={`${formInputClass} ${styles["cancel-reason-input"]}`}
          rows={3}
          maxLength={CANCEL_REASON_MAX}
          value={reason}
          placeholder="e.g. Family emergency, the guest had to leave before the food came"
          aria-invalid={showError && !isValid}
          onChange={(event) => setReason(event.target.value)}
        />
      </FormField>
      <ul className={styles["cancel-effects"]}>
        <li>The kitchen stops making it, and the customer is told it was cancelled.</li>
        <li>It isn't counted as a sale. The order and this reason stay in the records.</li>
        <li>{putBack ? `The customer gets ${putBack} back, ` : ""}{putBack ? "and" : "Any"} stars from this order are taken back.</li>
      </ul>
    </AdminModal>
  );
}
