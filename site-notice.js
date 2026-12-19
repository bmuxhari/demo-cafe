/* The "Before you order" notice: where the offers and loyalty points can be used. On the home page and the menu page,
   once per visit (until the tab is closed), and again every time a customer logs in. It closes only with "I understand",
   and anything that opens after it (Today's special, the location check) waits for that. */
import "./site-notice.css";

const SEEN = "kaapi-notice"; // kept until this tab is closed
const wasSeen = () => { try { return sessionStorage.getItem(SEEN) === "1"; } catch { return false; } };
const markSeen = () => { try { sessionStorage.setItem(SEEN, "1"); } catch {} };
const icon = (path) => `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;

export const NOTICE_POINTS = [
  "Offers don't apply during parties or events organised by Demo Cafe.",
  "Loyalty points can only be redeemed on this website.",
  "Offers and loyalty points from this website can't be claimed on a third-party table booking, at any time.",
];
export const NOTICE_IMPORTANT = "Our offers and loyalty points are only valid when you order through this website. They can't be claimed through any third-party booking.";

let open = null; // the one on screen, so it never shows twice at once

/* everyTime: show it even if it was seen in this visit (on log in). Resolves once the customer has pressed "I understand". */
export function openNotice({ everyTime = false } = {}) {
  if (open) return open;
  if (!everyTime && wasSeen()) return Promise.resolve();
  const box = document.createElement("dialog");
  box.className = "notice";
  box.setAttribute("aria-labelledby", "noticeTitle");
  box.setAttribute("aria-describedby", "noticeList");
  box.innerHTML = `<div class="notice__card">
    <div class="notice__head"><span class="notice__badge">${icon('<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5h.01"/>')}</span><h2 id="noticeTitle">Before you order</h2></div>
    <ol class="notice__list" id="noticeList">${NOTICE_POINTS.map((p) => `<li>${p}</li>`).join("")}</ol>
    <div class="notice__important" role="note">${icon('<path d="M12 3 2.5 20h19L12 3z"/><path d="M12 10v4.5M12 17.5h.01"/>')}<p><b>Important</b>${NOTICE_IMPORTANT}</p></div>
    <button class="btn btn--orange notice__ok" type="button">I understand</button>
  </div>`;
  document.body.append(box);
  open = new Promise((done) => {
    const close = () => { markSeen(); box.close(); box.remove(); open = null; done(); };
    box.querySelector(".notice__ok").addEventListener("click", close);
    box.addEventListener("cancel", (e) => e.preventDefault()); // the Esc key doesn't skip it: "I understand" does
  });
  box.tabIndex = -1;
  box.showModal();
  box.focus({ preventScroll: true }); // the pop-up itself, so the button doesn't look picked; Tab reaches it
  return open;
}
