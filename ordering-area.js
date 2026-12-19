/* The location pop-up (admin > Settings > Ordering area): asks customers to share their location when they log in or scan a
   table's QR, and again on an order once the last check is over an hour old. The server decides whether they're at the café
   (POST /api/ordering-area, server/ordering-area.js) and remembers a yes for an hour. Away from the café the page shows the
   menu to look at, with no Add buttons (isAway in menu-data.js). */
import "./ordering-area.css";
import { readPosition, positionPermission } from "./customer-position.js";

export const AWAY = { title: "Looks like you're away!", text: "Table ordering is only available while you're inside the cafe. Come on in, grab a seat, and try again. We'd love to serve you!" };

const PIN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>';
const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const blockedSteps = () => isApple()
  ? ["Open your iPhone's <b>Settings</b>, then <b>Privacy &amp; Security</b>, then <b>Location Services</b>, and turn it on.", "In the same list, tap your browser (<b>Safari Websites</b> or <b>Chrome</b>) and choose <b>While Using the App</b>.", "Come back here and tap <b>Try again</b>. If it still doesn't work, reload this page."]
  : ["Tap the icon to the left of the web address at the top of the page.", "Tap <b>Permissions</b>, then <b>Location</b>, and choose <b>Allow</b>.", "Come back here and tap <b>Try again</b>. If it still doesn't work, reload this page."];
const weakSteps = () => [`Turn on <b>Location</b> on your phone${isApple() ? ", with <b>Precise Location</b> on for your browser" : ", with <b>precise location</b> on"}.`, "Move closer to a window or the door.", "Tap <b>Try again</b>."];

/* each state of the pop-up: its heading, text, steps and button */
const SCREENS = {
  ask: () => ({ title: "Share your location to order", text: "We only take orders from people at the café. Tap the button, then choose <b>Allow</b> when your browser asks. We use your location only for this check and don't save it.", go: "Allow location" }),
  checking: () => ({ title: "Checking your location", text: "This takes a few seconds. If your browser asks, choose <b>Allow</b>." }),
  blocked: () => ({ title: "Location is blocked", text: "We need your location to take your order. To turn it on:", steps: blockedSteps(), go: "Try again" }),
  area_weak: (message) => ({ title: "We can't find you exactly", text: message || "We couldn't get your location.", steps: weakSteps(), go: "Try again" }),
  area_too_far: () => ({ ...AWAY, go: "Check again", later: "See the menu" }),
  trouble: (message) => ({ title: "We couldn't check your location", text: message, go: "Try again" }),
};

/* What a check comes to: { left } = at the café, good for that many milliseconds; { away: true } = not there;
   {} = not known (the customer closed the pop-up, or the location couldn't be read). send(location) asks the server. */
async function ask(send) {
  const { left } = await send(await readPosition());
  return { left };
}

/* The pop-up, from asking for the location to the answer. It opens on the right step for this browser. */
export async function checkArea(send) {
  const permission = await positionPermission();
  const first = permission === "granted" ? "checking" : permission === "denied" ? "blocked" : "ask";
  return new Promise((done) => {
    document.querySelector(".area")?.close();
    const box = document.createElement("dialog");
    box.className = "area";
    box.setAttribute("aria-labelledby", "areaTitle");
    box.tabIndex = -1;
    let over = false, sofar = {};
    const finish = (result) => {
      if (over) return;
      over = true;
      removeEventListener("popstate", leave);
      box.close(); box.remove();
      done(result);
    };
    const leave = () => finish(sofar);
    const show = (name, message) => {
      const { title, text, steps, go, later = name === "checking" ? "Cancel" : "Not now" } = SCREENS[name](message);
      box.innerHTML = `<span class="area__icon${name === "checking" ? " area__icon--busy" : ""}">${PIN}</span>
        <div aria-live="polite"><h2 id="areaTitle">${title}</h2><p>${text}</p></div>
        ${steps ? `<ol>${steps.map((s) => `<li>${s}</li>`).join("")}</ol>` : ""}
        <div class="area__btns">${go ? `<button class="btn btn--orange" type="button" data-go>${go}</button>` : ""}<button class="area__later" type="button" data-later>${later}</button></div>`;
      box.focus({ preventScroll: true });
    };
    const look = async () => {
      show("checking");
      try { finish(await ask(send)); } catch (e) {
        if (over) return;
        if (e.status === 401) return finish({}); // their login has run out: the page is on its way to the login
        sofar = e.code === "area_too_far" ? { away: true } : {};
        // a number is the browser's own answer: 1 = not allowed, the others = not found
        show(e.code === 1 ? "blocked" : typeof e.code === "number" ? "area_weak" : SCREENS[e.code] ? e.code : "trouble", e.message);
      }
    };
    box.addEventListener("click", (e) => {
      if (e.target.closest("[data-go]")) look();
      if (e.target.closest("[data-later]")) leave();
    });
    box.addEventListener("close", leave); // the Esc key or the phone's back button
    addEventListener("popstate", leave);
    document.body.append(box);
    box.showModal();
    if (first === "checking") look(); else show(first);
  });
}

/* the same without the pop-up, when the page opens: only if this browser already allows the location */
export async function checkAreaQuietly(send) {
  if ((await positionPermission()) !== "granted") return {};
  try { return await ask(send); } catch (e) { return e.code === "area_too_far" ? { away: true } : {}; }
}
export const isAreaProblem = (e) => /^area_/.test(e?.code || "");
