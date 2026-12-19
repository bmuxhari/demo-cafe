/* Settings, from Supabase: the café's details shown on the customer site (name, phone, address, map link), the offers
   printed on the table QR stickers (with a preview) and the PIN for the kitchen screen (kitchen.html), kept as a hash the server checks and never shown.
   Tables are added and removed on the Tables page. Only the owner can change these. */
import { useState } from "react";
import { Armchair, Save } from "lucide-react";
import { SectionCard } from "../components/SectionCard";
import { AdminButton } from "../components/AdminButton";
import { FormField, ModalSection, formInputClass, formTwoColumnClass } from "../components/AdminModal";
import { useAdminToast } from "../components/useAdminToast";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { PageHeaderActions } from "../layout/PageHeaderActions";
import { adminRead, adminSave, needAdminSupabase, problemMessage } from "../supabase/adminSupabaseRequests";
import { isOwner, useStaffMember } from "../supabase/useAdminSession";
import { useSupabaseData } from "../supabase/useSupabaseData";
import { readSettings, saveCafeDetails, saveGstNumber, saveKitchenPin, saveStickerNote, type SettingsData } from "./useSettingsData";
import { DEFAULT_STICKER_NOTE, STICKER_NOTE_MAX, parseStickerNote } from "../tables/tableStickerNote";
import { KotPrintersCard } from "./KotPrintersCard";
import { OrderingAreaCard } from "./OrderingAreaCard";
import styles from "./SettingsPage.module.css";

/* the offers as they print on the sticker: each block's heading, then its bullets and lines */
export function StickerNotePreview({ note }: { note: string }) {
  const blocks = parseStickerNote(note);
  if (!blocks.length) return <p className={styles["sticker-preview-empty"]}>No offers: the stickers print the QR only.</p>;
  return (
    <div className={styles["sticker-preview"]}>
      {blocks.map((block, index) => (
        <section key={index} className={styles["sticker-preview-block"]}>
          <h4>{block.heading}</h4>
          {block.lines.map((line, lineIndex) => (line.isBullet ? <p key={lineIndex} className={styles["sticker-preview-bullet"]}>{line.text}</p> : <p key={lineIndex}>{line.text}</p>))}
        </section>
      ))}
    </div>
  );
}

/* Website ordering, from Supabase (cafe_settings.web_ordering, 027_qr-ordering.sql).
   On: anyone can order on the website. Off: the website shows the menu and order history only, and orders come from the
   QR stickers on the tables (each carries its table's code). Only the owner can switch it; the site follows within 30 seconds. */
async function readWebOrdering() {
  const row = await adminRead(needAdminSupabase().from("cafe_settings").select("web_ordering").maybeSingle());
  return (row as { web_ordering?: boolean } | null)?.web_ordering !== false;
}
async function saveWebOrdering(isOn: boolean) {
  await adminSave(needAdminSupabase().from("cafe_settings").update({ web_ordering: isOn }).eq("id", true).select("id"), { mustChangeRows: true });
}

function WebOrderingCard({ showToast }: { showToast: ReturnType<typeof useAdminToast>["showToast"] }) {
  const { state, reload } = useSupabaseData(readWebOrdering);
  const canSwitch = isOwner(useStaffMember());
  const [isSaving, setIsSaving] = useState(false);
  async function change(isOn: boolean) {
    setIsSaving(true);
    try {
      await saveWebOrdering(isOn);
      await reload();
      showToast(isOn ? "Website ordering is on" : "Website ordering is off. Orders come from the table QR codes.");
    } catch (problem) {
      showToast(problemMessage(problem), "error");
    } finally {
      setIsSaving(false);
    }
  }
  const isOn = state.status === "ready" && state.data;
  const subtitle = state.status === "loading" ? "Loading…"
    : state.status === "problem" ? `We couldn't load this. ${state.message}`
    : isOn ? "On: anyone can order on the website and choose a table. Print the new QR stickers (Tables page) before you turn it off."
    : "Off: the website shows the menu and order history. Customers order by scanning the QR on their table.";
  return (
    <SectionCard
      title="Website ordering"
      subtitle={`${subtitle}${canSwitch ? "" : " Only the owner can switch this."}`}
      tools={state.status === "ready" && (
        <ToggleSwitch isOn={state.data} label="Website ordering" onText="On" offText="Off" isDisabled={!canSwitch || isSaving} onChange={(next) => void change(next)} />
      )}
    >
      {null}
    </SectionCard>
  );
}

type FieldKey = "cafeName" | "phone" | "address" | "mapsLink" | "gstNumber" | "stickerNote" | "newPin" | "confirmPin";

export function SettingsPage() {
  const { state, reload } = useSupabaseData(readSettings);
  if (state.status === "loading") return <p className={styles["settings-status-message"]} role="status">Loading settings…</p>;
  if (state.status === "problem") {
    return (
      <div className={styles["settings-status-message"]} role="alert">
        <p>We couldn't load the settings. {state.message}</p>
        <AdminButton variant="secondary" onClick={() => void reload()}>Try again</AdminButton>
      </div>
    );
  }
  // a fresh form each time the saved values change
  const saved = state.data;
  return <SettingsForm key={JSON.stringify(saved)} saved={saved} reload={reload} />;
}

function SettingsForm({ saved, reload }: { saved: SettingsData; reload: () => Promise<void> }) {
  const canEdit = isOwner(useStaffMember());
  const [cafeName, setCafeName] = useState(saved.cafeName);
  const [phone, setPhone] = useState(saved.phone);
  const [address, setAddress] = useState(saved.address);
  const [mapsLink, setMapsLink] = useState(saved.mapsLink);
  const [gstNumber, setGstNumber] = useState(saved.gstNumber);
  const [stickerNote, setStickerNote] = useState(saved.stickerNote);
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [isSaving, setIsSaving] = useState(false);
  const { toast, showToast } = useAdminToast();

  const detailsChanged = cafeName !== saved.cafeName || phone !== saved.phone || address !== saved.address || mapsLink !== saved.mapsLink;
  const noteChanged = stickerNote.trim() !== saved.stickerNote.trim();
  const gstChanged = gstNumber !== saved.gstNumber;
  const hasChanges = detailsChanged || gstChanged || noteChanged || newPin !== "" || confirmPin !== "";

  async function save() {
    const nextErrors: typeof errors = {};
    if (!cafeName.trim()) nextErrors.cafeName = "Enter the cafe's name.";
    if (!/^[6-9]\d{9}$/.test(phone)) nextErrors.phone = "Enter a 10-digit mobile number.";
    if (address.trim().length < 5) nextErrors.address = "Enter the address.";
    if (mapsLink && !/^https:\/\/\S+$/.test(mapsLink.trim())) nextErrors.mapsLink = "Paste the full link, starting with https://";
    if (gstNumber && !/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstNumber)) nextErrors.gstNumber = "Check the number: 15 letters and numbers, as on your GST certificate.";
    if (stickerNote.length > STICKER_NOTE_MAX) nextErrors.stickerNote = `Keep it under ${STICKER_NOTE_MAX.toLocaleString("en-IN")} letters.`;
    if (newPin || confirmPin) {
      if (!/^\d{4,6}$/.test(newPin)) nextErrors.newPin = "Use 4 to 6 numbers.";
      else if (newPin !== confirmPin) nextErrors.confirmPin = "The two PINs don't match.";
    }
    setErrors(nextErrors);
    const firstError = (["cafeName", "phone", "address", "mapsLink", "gstNumber", "stickerNote", "newPin", "confirmPin"] as const).find((field) => nextErrors[field]);
    if (firstError) { document.getElementById(`settings-${firstError}`)?.focus(); return; }

    setIsSaving(true);
    try {
      if (detailsChanged) await saveCafeDetails({ cafeName: cafeName.trim(), phone, address: address.trim(), mapsLink: mapsLink.trim() });
      if (gstChanged) await saveGstNumber(gstNumber);
      if (noteChanged) await saveStickerNote(stickerNote);
      if (newPin) await saveKitchenPin(newPin);
      showToast(newPin ? "Settings saved. Tell the kitchen the new PIN." : noteChanged && !detailsChanged ? "Sticker text saved. Print the stickers again from the Tables page." : "Settings saved. The customer site shows them within a few minutes.");
      setNewPin("");
      setConfirmPin("");
      await reload();
    } catch (problem) {
      showToast(problemMessage(problem), "error");
    } finally {
      setIsSaving(false);
    }
  }

  const saveButton = canEdit && (
    <AdminButton type="submit" form="settings-form" Icon={Save} disabled={!hasChanges || isSaving}>
      {isSaving ? "Saving…" : hasChanges ? "Save settings" : "Saved"}
    </AdminButton>
  );

  return (
    <>
      <PageHeaderActions>{saveButton}</PageHeaderActions>

      <WebOrderingCard showToast={showToast} />
      <OrderingAreaCard showToast={showToast} />
      <KotPrintersCard showToast={showToast} />

      <SectionCard title="Cafe settings" subtitle={canEdit ? "Only the owner can change these." : "Only the owner can change these. You can see them."}>
        <form id="settings-form" className={styles["settings-form"]} noValidate onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <fieldset className={styles["settings-fieldset"]} disabled={!canEdit}>
            <ModalSection number={1} title="Cafe details" note="Shown on the customer site: contact, address and directions.">
              <div className={formTwoColumnClass}>
                <FormField label="Cafe name" htmlFor="settings-cafeName" error={errors.cafeName}>
                  <input id="settings-cafeName" className={formInputClass} value={cafeName} onChange={(event) => setCafeName(event.target.value)} aria-invalid={Boolean(errors.cafeName)} maxLength={60} />
                </FormField>
                <FormField label="Phone for customers" htmlFor="settings-phone" error={errors.phone}>
                  <input id="settings-phone" className={formInputClass} inputMode="numeric" value={phone} onChange={(event) => setPhone(event.target.value.replace(/[^\d]/g, "").slice(-10))} aria-invalid={Boolean(errors.phone)} />
                </FormField>
              </div>
              <FormField label="Address" htmlFor="settings-address" error={errors.address}>
                <textarea id="settings-address" className={formInputClass} value={address} onChange={(event) => setAddress(event.target.value)} aria-invalid={Boolean(errors.address)} maxLength={200} />
              </FormField>
              <FormField label="Google Maps link" htmlFor="settings-mapsLink" error={errors.mapsLink} hint="From Google Maps: Share → Copy link.">
                <input id="settings-mapsLink" type="url" className={formInputClass} value={mapsLink} onChange={(event) => setMapsLink(event.target.value)} aria-invalid={Boolean(errors.mapsLink)} />
              </FormField>
              <FormField label="GST number (GSTIN)" htmlFor="settings-gstNumber" error={errors.gstNumber} hint="Shown at the top of every bill. Leave empty to hide it.">
                <input id="settings-gstNumber" className={formInputClass} value={gstNumber} onChange={(event) => setGstNumber(event.target.value.toUpperCase().replace(/[^0-9A-Z]/g, ""))} aria-invalid={Boolean(errors.gstNumber)} maxLength={15} autoComplete="off" />
              </FormField>
            </ModalSection>
          </fieldset>

          <div className={styles["settings-side-column"]}>
            <ModalSection number={3} title="Tables" note="Each table gets its own ordering link and QR sticker.">
              <p className={styles["settings-tables-note"]}>
                <Armchair aria-hidden="true" strokeWidth={1.8} />
                <span>The café has <b>{saved.tableCount} {saved.tableCount === 1 ? "table" : "tables"}</b>. Add or remove tables on the <a href="#/tables">Tables page</a>.</span>
              </p>
            </ModalSection>

            <fieldset className={styles["settings-fieldset"]} disabled={!canEdit}>
              <ModalSection number={4} title="Kitchen screen PIN" note="The kitchen types this to open kitchen.html. The current PIN is hidden; leave these empty to keep it.">
                <div className={formTwoColumnClass}>
                  <FormField label="New PIN" htmlFor="settings-newPin" error={errors.newPin}>
                    <input id="settings-newPin" type="password" className={formInputClass} inputMode="numeric" autoComplete="new-password" value={newPin} onChange={(event) => setNewPin(event.target.value.replace(/[^\d]/g, "").slice(0, 6))} aria-invalid={Boolean(errors.newPin)} />
                  </FormField>
                  <FormField label="Type it again" htmlFor="settings-confirmPin" error={errors.confirmPin}>
                    <input id="settings-confirmPin" type="password" className={formInputClass} inputMode="numeric" autoComplete="new-password" value={confirmPin} onChange={(event) => setConfirmPin(event.target.value.replace(/[^\d]/g, "").slice(0, 6))} aria-invalid={Boolean(errors.confirmPin)} />
                  </FormField>
                </div>
              </ModalSection>
            </fieldset>
          </div>

          <fieldset className={`${styles["settings-fieldset"]} ${styles["settings-full-row"]}`} disabled={!canEdit}>
            <ModalSection number={2} title="QR sticker text" note="Printed beside the QR code on every table sticker (Tables page → Print QR stickers). Print them again after a change.">
              <div className={styles["sticker-note-row"]}>
                <FormField
                  label="Offers and specials" htmlFor="settings-stickerNote" error={errors.stickerNote}
                  hint={`A blank line starts a new block. The first line of a block is its heading; start a line with "- " for a bullet. ${stickerNote.length.toLocaleString("en-IN")} of ${STICKER_NOTE_MAX.toLocaleString("en-IN")} letters. Leave it empty for no offers.`}
                >
                  <textarea
                    id="settings-stickerNote" className={`${formInputClass} ${styles["sticker-note-input"]}`} value={stickerNote}
                    onChange={(event) => setStickerNote(event.target.value)} aria-invalid={Boolean(errors.stickerNote)} maxLength={STICKER_NOTE_MAX}
                  />
                </FormField>
                <div>
                  <p className={styles["sticker-preview-label"]}>How it prints</p>
                  <StickerNotePreview note={stickerNote} />
                </div>
              </div>
              {!saved.canSaveStickerNote && <p className={styles["sticker-note-warning"]} role="status">To save changes here, run supabase/migrations/026_qr-sticker-note.sql in the Supabase SQL Editor. Until then the stickers print the text shown.</p>}
              {canEdit && stickerNote.trim() !== DEFAULT_STICKER_NOTE && (
                <button type="button" className={styles["sticker-note-reset"]} onClick={() => setStickerNote(DEFAULT_STICKER_NOTE)}>Use the first wording again</button>
              )}
            </ModalSection>
          </fieldset>

          {saveButton && <div className={styles["settings-bottom-row"]}>{saveButton}</div>}
        </form>
      </SectionCard>
      {toast}
    </>
  );
}
