/* Ordering area, from Supabase (cafe_settings.ordering_area_*, 034_ordering-area.sql).
   On: an order is taken only from a phone within the distance set here from the café, checked by GPS on every order.
   The owner sets the café's location by standing there and pressing the button, or by pasting it from Google Maps. */
import { useState } from "react";
import { LocateFixed, Save } from "lucide-react";
import { SectionCard } from "../components/SectionCard";
import { AdminButton } from "../components/AdminButton";
import { FormField, formInputClass, formTwoColumnClass } from "../components/AdminModal";
import { ToggleSwitch } from "../components/ToggleSwitch";
import type { useAdminToast } from "../components/useAdminToast";
import { AdminRequestError, adminSave, explainSupabaseError, needAdminSupabase, problemMessage } from "../supabase/adminSupabaseRequests";
import { isOwner, useStaffMember } from "../supabase/useAdminSession";
import { useSupabaseData } from "../supabase/useSupabaseData";
import { readPosition } from "../../customer-position.js";
import styles from "./OrderingAreaCard.module.css";

type ShowToast = ReturnType<typeof useAdminToast>["showToast"];
type Place = { lat: number; lng: number };
type OrderingArea = { isOn: boolean; place: Place | null; meters: number };
type AreaRow = { ordering_area_on?: boolean; ordering_area_lat?: number | null; ordering_area_lng?: number | null; ordering_area_meters?: number };

const DISTANCES = [50, 100, 150, 200];
const LEAST = 20, MOST = 5000; // the same limits as the database

async function readOrderingArea(): Promise<OrderingArea> {
  const { data, error } = await needAdminSupabase().from("cafe_settings").select("*").maybeSingle();
  if (error) throw new AdminRequestError(explainSupabaseError(error));
  const row = (data ?? {}) as AreaRow;
  if (!("ordering_area_on" in row)) throw new AdminRequestError("Run supabase/migrations/034_ordering-area.sql in the Supabase SQL Editor first.");
  const lat = row.ordering_area_lat ?? null, lng = row.ordering_area_lng ?? null;
  return { isOn: row.ordering_area_on === true, place: lat !== null && lng !== null ? { lat, lng } : null, meters: row.ordering_area_meters ?? 100 };
}
const saveColumns = (columns: AreaRow) =>
  adminSave(needAdminSupabase().from("cafe_settings").update(columns).eq("id", true).select("id"), { mustChangeRows: true });

/* "12.971599, 77.594566", as Google Maps copies it */
function parsePlace(text: string): Place | null {
  const match = /^\s*\(?\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*\)?\s*$/.exec(text);
  if (!match) return null;
  const lat = Number(match[1]), lng = Number(match[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}
const placeText = (place: Place | null) => (place ? `${place.lat.toFixed(6)}, ${place.lng.toFixed(6)}` : "");

export function OrderingAreaCard({ showToast }: { showToast: ShowToast }) {
  const { state, reload } = useSupabaseData(readOrderingArea);
  if (state.status !== "ready") {
    return <SectionCard title="Ordering area" subtitle={state.status === "loading" ? "Loading…" : `We couldn't load this. ${state.message}`}>{null}</SectionCard>;
  }
  // a fresh form each time the saved place or distance changes
  return <OrderingAreaForm key={`${placeText(state.data.place)} ${state.data.meters}`} saved={state.data} reload={reload} showToast={showToast} />;
}

function OrderingAreaForm({ saved, reload, showToast }: { saved: OrderingArea; reload: () => Promise<void>; showToast: ShowToast }) {
  const canEdit = isOwner(useStaffMember());
  const [placeInput, setPlaceInput] = useState(placeText(saved.place));
  const [distance, setDistance] = useState(String(saved.meters));
  const [isOther, setIsOther] = useState(!DISTANCES.includes(saved.meters));
  const [errors, setErrors] = useState<{ place?: string; distance?: string }>({});
  const [found, setFound] = useState("");
  const [isFinding, setIsFinding] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const place = parsePlace(placeInput);
  const hasChanges = placeInput.trim() !== placeText(saved.place) || distance !== String(saved.meters);

  async function findMe() {
    setIsFinding(true);
    setFound("");
    try {
      const at = await readPosition();
      if (at.accuracy > 100) {
        setErrors({ place: `This device only gave a rough location (give or take ${Math.round(at.accuracy)} meters). Use a phone with GPS on, or paste it from Google Maps.` });
        return;
      }
      setPlaceInput(placeText(at));
      setErrors({});
      setFound(`Found you, give or take ${Math.max(1, Math.round(at.accuracy))} meters. Check it on the map, then save.`);
    } catch (problem) {
      setErrors({ place: (problem as { code?: number }).code === 1
        ? "Location is blocked for this site. Allow it in your browser's settings, or paste it from Google Maps."
        : "We couldn't get your location. Turn on GPS and try again, or paste it from Google Maps." });
    } finally {
      setIsFinding(false);
    }
  }

  async function save(isOn: boolean) {
    // switching off always works, whatever is typed in the boxes
    const onlySwitchOff = !isOn && saved.isOn;
    const meters = Number(distance);
    if (!onlySwitchOff) {
      const nextErrors: typeof errors = {};
      if (!place && (isOn || placeInput.trim())) nextErrors.place = placeInput.trim() ? "Use two numbers with a comma, e.g. 12.971599, 77.594566." : "Set the cafe's location first.";
      if (!Number.isInteger(meters) || meters < LEAST || meters > MOST) nextErrors.distance = `Enter ${LEAST} to ${MOST.toLocaleString("en-IN")} meters.`;
      setErrors(nextErrors);
      if (nextErrors.place || nextErrors.distance) { document.getElementById(nextErrors.place ? "ordering-area-place" : "ordering-area-meters")?.focus(); return; }
    }
    setIsSaving(true);
    try {
      await saveColumns(onlySwitchOff ? { ordering_area_on: false }
        : { ordering_area_on: isOn, ordering_area_lat: place?.lat ?? null, ordering_area_lng: place?.lng ?? null, ordering_area_meters: meters });
      await reload();
      showToast(onlySwitchOff ? "Ordering area is off. Customers can order from anywhere." : isOn ? `Customers can order within ${meters} meters of the cafe.` : "Ordering area saved. Switch it on to start using it.");
    } catch (problem) {
      showToast(problemMessage(problem), "error");
    } finally {
      setIsSaving(false);
    }
  }

  const subtitle = saved.isOn
    ? `On: customers must share their location and be within ${saved.meters} meters of the cafe to order.`
    : "Off: customers can order from anywhere. Set the cafe's location, then switch this on.";
  return (
    <SectionCard
      title="Ordering area"
      subtitle={`${subtitle}${canEdit ? "" : " Only the owner can change this."}`}
      tools={<ToggleSwitch isOn={saved.isOn} label="Ordering area" onText="On" offText="Off" isDisabled={!canEdit || isSaving} onChange={(next) => void save(next)} />}
    >
      <form noValidate onSubmit={(event) => { event.preventDefault(); void save(saved.isOn); }}>
        <fieldset className={styles["area-fieldset"]} disabled={!canEdit || isSaving}>
          <div className={formTwoColumnClass}>
            <div className={styles["area-place"]}>
              <FormField label="Cafe's location (latitude, longitude)" htmlFor="ordering-area-place" error={errors.place} hint={found || "Stand in the middle of the cafe and use the button. Or in Google Maps, right-click the cafe and click the two numbers to copy them."}>
                <input id="ordering-area-place" className={formInputClass} value={placeInput} placeholder="12.971599, 77.594566" autoComplete="off" onChange={(event) => { setPlaceInput(event.target.value); setFound(""); }} aria-invalid={Boolean(errors.place)} />
              </FormField>
              <div className={styles["area-place-tools"]}>
                <AdminButton variant="secondary" isSmall Icon={LocateFixed} disabled={isFinding} onClick={() => void findMe()}>{isFinding ? "Finding you…" : "Use my current location"}</AdminButton>
                {place && <a className={styles["area-map-link"]} href={`https://www.google.com/maps?q=${place.lat},${place.lng}`} target="_blank" rel="noopener noreferrer">Check on the map</a>}
              </div>
            </div>
            <div className={styles["area-distance"]}>
              <FormField label="Customers can order within" htmlFor="ordering-area-distance" error={isOther ? undefined : errors.distance} hint={isOther ? undefined : "GPS is less exact indoors. Below 100 meters, some people at your tables may be blocked."}>
                <select id="ordering-area-distance" className={formInputClass} value={isOther ? "other" : distance} onChange={(event) => { const other = event.target.value === "other"; setIsOther(other); if (!other) setDistance(event.target.value); }}>
                  {DISTANCES.map((meters) => <option key={meters} value={meters}>{meters} meters</option>)}
                  <option value="other">Other distance</option>
                </select>
              </FormField>
              {isOther && (
                <FormField label="Distance in meters" htmlFor="ordering-area-meters" error={errors.distance} hint="GPS is less exact indoors. Below 100 meters, some people at your tables may be blocked.">
                  <input id="ordering-area-meters" className={formInputClass} inputMode="numeric" value={distance} onChange={(event) => setDistance(event.target.value.replace(/\D/g, "").slice(0, 4))} aria-invalid={Boolean(errors.distance)} />
                </FormField>
              )}
            </div>
          </div>
          {canEdit && (
            <div className={styles["area-save-row"]}>
              <AdminButton type="submit" Icon={Save} disabled={!hasChanges || isSaving}>{isSaving ? "Saving…" : hasChanges ? "Save ordering area" : "Saved"}</AdminButton>
            </div>
          )}
        </fieldset>
      </form>
    </SectionCard>
  );
}
