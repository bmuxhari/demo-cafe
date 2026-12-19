/* The Today's special pop-up, on the home page and the menu page. It shows only on Monday and Wednesday, 11am to 4pm
   (SPECIALS in menu-data.js): once per visit, and again every time a customer logs in. Sold-out dishes are left out. */
import "./todays-special.css";
import { photoSrc, SPECIALS, SPECIALS_DAYS, specialItems, isOutOfStock } from "./menu-data.js";

export const TODAYS_SPECIAL = "todays-special"; // its part of the menu: orders.html?cat=todays-special
const SEEN = "kaapi-todays-special"; // kept until this tab is closed
const wasSeen = () => { try { return sessionStorage.getItem(SEEN) === "1"; } catch { return false; } };
const markSeen = () => { try { sessionStorage.setItem(SEEN, "1"); } catch {} };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const clock = (h) => `${h % 12 || 12}${h < 12 ? "am" : "pm"}`;
const icon = (path) => `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;

/* everyTime: show it even if it was already seen in this tab (used on log in).
   onPick({ dish, cat }): on the menu page, opens the menu there without a reload; elsewhere the links do it. */
export function openTodaysSpecial({ everyTime = false, onPick } = {}) {
  const dishes = specialItems().filter((m) => !isOutOfStock(m));
  if (!dishes.length || document.querySelector(".today") || (!everyTime && wasSeen())) return;
  markSeen();
  const box = document.createElement("dialog");
  box.className = "today";
  box.setAttribute("aria-labelledby", "todayTitle");
  box.innerHTML = `<div class="today__card">
    <button class="today__close" type="button" aria-label="Close">${icon('<path d="M6 6l12 12M18 6 6 18"/>')}</button>
    <div class="today__side">
      <img class="today__logo" src="images/logo-sm.webp" alt="Demo Cafe" width="450" height="450" />
      <div><h2 id="todayTitle">Today's Special</h2>
        <p class="today__days">${SPECIALS_DAYS.replace("only", "Only")}</p>
        <p class="today__time">${icon('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>')}${clock(SPECIALS.from)} – ${clock(SPECIALS.to)}</p></div>
    </div>
    <div class="today__main">
      <div class="today__dishes today__dishes--${dishes.length}">${dishes.map((m) => `<a class="today__dish" href="orders.html?dish=${m.id}" data-dish="${m.id}"><img src="${esc(photoSrc(m.img))}" alt="" /><span>${esc(m.name)}</span></a>`).join("")}</div>
      <div class="today__foot"><span class="today__place">${icon('<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.500"/>')}MG Road, Bengaluru</span>
        <a class="btn btn--orange today__order" href="orders.html?cat=${TODAYS_SPECIAL}">Order now${icon('<path d="M5 12h14M13 6l6 6-6 6"/>')}</a></div>
    </div></div>`;
  document.body.append(box);
  const close = () => { clearInterval(ending); box.close(); box.remove(); };
  const ending = setInterval(() => { if (!specialItems().length) close(); }, 15_000); // 4pm: it goes by itself
  box.addEventListener("close", close); // the Esc key or the phone's back button
  box.addEventListener("click", (e) => {
    const link = e.target.closest("a");
    if (e.target === box || e.target.closest(".today__close")) return close(); // the dark part around it closes it too
    if (!link || !onPick || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    close();
    onPick({ dish: link.dataset.dish || "", cat: link.dataset.dish ? "" : TODAYS_SPECIAL });
  });
  box.tabIndex = -1;
  box.showModal();
  box.focus({ preventScroll: true }); // the pop-up itself, so no button looks picked
}
