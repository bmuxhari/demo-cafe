/* Staff screen: today's orders, newest first, with their KOT. Orders aren't moved through steps any more:
   once placed, the kitchen makes it and staff bring it over. */
import { api } from "./api-client.js";
const root = document.querySelector("#kitchen");
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
let pin = sessionStorage.getItem("kaapi-pin") || "", timer;
let note = { text: "", until: 0 }; // a short message after "Reprint KOT"

const call = (body, path = "kitchen") => api(path, body, { "x-kitchen-pin": pin.replace(/[^\x20-\x7e]/g, "") });
/* the kitchen ticket (KOT) line: shown only when the server has a KOT printer */
const kotLine = (o) => o.kotPrinted === undefined ? "" :
  `<p class="kot${o.kotPrinted ? "" : " kot--waiting"}"><span>${o.kotPrinted ? "KOT printed" : "KOT waiting for the printer"}</span><button type="button" data-kot="${o.id}">Reprint KOT</button></p>`;
function login(msg = "") {
  clearInterval(timer);
  root.innerHTML = `<div class="narrow"><h1>Kitchen</h1><section class="card"><form id="pinForm"><label for="pin">Staff PIN</label><input id="pin" type="password" inputmode="numeric" autocomplete="off" /><p class="err" role="alert">${esc(msg)}</p><button class="btn btn--green" type="submit">Open orders</button></form></section></div>`;
  document.querySelector("#pinForm").onsubmit = (e) => { e.preventDefault(); pin = document.querySelector("#pin").value.trim(); open(); };
}
async function load() {
  try {
    const { orders, printer } = await call();
    const warn = printer?.on && !printer.ok ? `<p class="printer-warn" role="alert">KOTs aren't printing. Check the printer is switched on, has paper and its network cable is in, and that the print helper is running on the café computer. Tickets will print once it is back.</p>` : "";
    const told = Date.now() < note.until ? `<p class="printer-note" role="status">${esc(note.text)}</p>` : "";
    root.innerHTML = `<div class="head"><div><h1>Today's orders</h1><p>${orders.length ? `${orders.length} ${orders.length === 1 ? "order" : "orders"} today, newest first. Updates by itself.` : "No orders yet today. New orders will appear here."}</p></div></div>
      ${warn}${told}
      <div class="tickets">${orders.map((o) => `<article class="ticket ticket--placed"><header><b>Table ${o.table}</b><span>KOT #${o.kotNumber}</span></header>
        <small>${esc(o.name)}, ${new Date(o.placedAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}</small>
        ${kotLine(o)}
        <ul>${o.items.map((i) => `<li><b>${i.qty}</b> ${esc(i.name)}</li>`).join("")}</ul>
        ${o.prize ? `<p class="treat">Free from the wheel: <b>${esc(o.prize)}</b></p>` : o.spin ? `<p class="treat">Wheel treat: the customer hasn't spun yet</p>` : ""}
        ${o.freeDessert ? `<p class="treat">Free with stars: <b>${esc(o.freeDessert.name)}</b></p>` : ""}
        ${o.freeDrink ? `<p class="treat">Free with stars: <b>${esc(o.freeDrink.name)}</b></p>` : ""}
        <p class="owed">Bill <b>₹${Number(o.total).toLocaleString("en-IN")}</b></p></article>`).join("")}</div>`;
    sessionStorage.setItem("kaapi-pin", pin);
    return true;
  } catch (e) {
    if (!e.status && root.querySelector(".tickets")) return true; // connection blip: keep the last list and try again
    sessionStorage.removeItem("kaapi-pin");
    login(e.message);
    return false;
  }
}
async function open() { clearInterval(timer); if (await load()) timer = setInterval(load, 5000); }
root.addEventListener("click", async (e) => {
  const k = e.target.closest("[data-kot]");
  if (!k || k.disabled) return;
  k.disabled = true; k.textContent = "Printing…";
  try { await call({ id: k.dataset.kot }, "kitchen-kot"); note = { text: "The KOT will print again in a few seconds.", until: Date.now() + 6000 }; }
  catch (err) { note = { text: err.message, until: Date.now() + 10000 }; }
  load();
});
if (pin) open(); else login();
