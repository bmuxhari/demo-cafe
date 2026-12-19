import Lenis from "lenis";
import "lenis/dist/lenis.css";

/* Smooth, gliding scroll for mouse wheels and trackpads, like scrolling on an iPhone.
   Phones keep their own native momentum scroll; people who ask for reduced motion get normal scrolling. */
export const smooth = new Lenis({ autoRaf: true, lerp: 0.085, anchors: true, autoToggle: true, allowNestedScroll: true, stopInertiaOnNavigate: true });

/* Cart count and profile initial in the navbar, on every page. */
import { isOutOfStock, mostYouCanOrder, canOrderHere } from "./menu-data.js";
export function paintCart(cart) {
  document.querySelector("#cartLink").hidden = !canOrderHere(); // website ordering off and no table QR: no cart (menu-data.js)
  const n = Object.entries(cart).reduce((s, [id, q]) => s + (id.includes("~") ? 0 : q), 0); // add-ons count with their dish
  const badge = document.querySelector("#cartCount"), link = document.querySelector("#cartLink");
  badge.textContent = n > 99 ? "99+" : n;
  badge.hidden = !n;
  link.setAttribute("aria-label", n ? `Cart, ${n} ${n === 1 ? "item" : "items"}` : "Cart, empty");
}
export function paintProfile(user) {
  const link = document.querySelector("#profileLink");
  link.classList.toggle("in", Boolean(user));
  link.querySelector("b").textContent = user ? [...user.name][0].toUpperCase() : "";
  link.setAttribute("aria-label", user ? `Your profile, ${user.name}` : "Log in or see your profile");
}
/* "Add", or − 1 + once the item is in the cart. Stock (menu-data.js): "Out of stock" instead of Add at 0,
   and + stops at what is left */
export const buyButton = (m, qty) => qty
  ? `<div class="qty" role="group" aria-label="${m.name}"><button data-qty="-1" data-id="${m.id}" aria-label="One less ${m.name}">−</button><b aria-live="polite">${qty}</b><button data-qty="1" data-id="${m.id}" ${qty >= mostYouCanOrder(m) && m.stockLeft !== undefined ? `disabled aria-label="No more ${m.name} left"` : `aria-label="One more ${m.name}"`}>+</button></div>`
  : isOutOfStock(m) ? `<span class="qty qty--out-of-stock">Out of stock</span>`
  : `<button class="qty qty--add" data-qty="1" data-id="${m.id}" aria-label="Add ${m.name}">Add</button>`;
