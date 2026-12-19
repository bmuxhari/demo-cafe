/* Where this phone is, by GPS. Used for the ordering area: by customers (ordering-area.js) and by the owner in admin > Settings.
   Resolves to { lat, lng, accuracy } (accuracy: give or take this many meters); rejects with code 1 = not allowed, 2 or 3 = not found. */
const GOOD = 25;      // meters: close enough to stop looking
const LOOK = 7_000;   // the first answer is often rough: keep the best one found in this time
const GIVE_UP = 20_000;

export function readPosition() {
  return new Promise((done, fail) => {
    if (!navigator.geolocation) return fail({ code: 2 });
    let best = null, problem = null, look;
    const stop = () => { navigator.geolocation.clearWatch(watch); clearTimeout(look); clearTimeout(giveUp); };
    const finish = () => { stop(); if (best) done(best); else fail(problem || { code: 3 }); };
    const giveUp = setTimeout(finish, GIVE_UP + 60_000); // 60 seconds more, to read and answer the browser's question
    const watch = navigator.geolocation.watchPosition(({ coords }) => {
      if (!best || coords.accuracy < best.accuracy) best = { lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy };
      look ||= setTimeout(finish, LOOK);
      if (best.accuracy <= GOOD) finish();
    }, (e) => {
      problem = { code: e.code };
      if (e.code === 1 || !best) finish();
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: GIVE_UP });
  });
}

/* "granted", "denied" or "prompt" (also when the browser can't say) */
export async function positionPermission() {
  try { return (await navigator.permissions.query({ name: "geolocation" })).state; } catch { return "prompt"; }
}
