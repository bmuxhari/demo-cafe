/* Ordering only near the café (admin > Settings > Ordering area, 034_ordering-area.sql): is this customer close enough?
   Nothing here saves or logs where the customer is. */
const EXTRA = 30;       // GPS is weak indoors: up to this many meters of the phone's own "give or take" count for the customer
const TOO_ROUGH = 200;  // a location that could be off by more than this can't say whether they're at the café

/* meters between two places on the map */
export function metersBetween(a, b) {
  const rad = (d) => (d * Math.PI) / 180, dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/* settings: the cafe_settings row. at: { lat, lng, accuracy } from the customer's phone.
   null when they may order, otherwise { code, message }; the page (ordering-area.js) goes by the code. */
export function orderingAreaProblem(settings, at) {
  if (!settings?.ordering_area_on) return null; // off, or 034 hasn't been run yet
  const { lat, lng, accuracy } = at && typeof at === "object" ? at : {};
  const isPlace = [lat, lng, accuracy].every(Number.isFinite) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && accuracy >= 0;
  if (!isPlace) return { code: "area_no_location", message: "Please share your location to order. We only take orders from people at the café." };
  if (accuracy > TOO_ROUGH) return { code: "area_weak", message: "Your phone only gave us a rough location, so we can't tell if you're at the café." };
  const radius = settings.ordering_area_meters, away = metersBetween({ lat: settings.ordering_area_lat, lng: settings.ordering_area_lng }, { lat, lng });
  if (away - Math.min(accuracy, EXTRA) <= radius) return null;
  if (away - accuracy <= radius) return { code: "area_weak", message: "Your phone's location isn't exact enough to tell if you're at the café." };
  return { code: "area_too_far", message: "Looks like you're away! Table ordering is only available while you're inside the cafe. Come on in, grab a seat, and try again. We'd love to serve you!" };
}
