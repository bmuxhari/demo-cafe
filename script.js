import { photoSrc, sectionPhoto, SECTION_PHOTO_MISSING, MENU, menuNow, CATEGORIES, POPULAR, CAFE, getCart, saveCart, isOutOfStock, mostYouCanOrder, stockNote, findItem, SPECIALS_DAYS, SPECIALS_HOURS, specialsOn, specialItems, priceNow, canOrderHere } from "./menu-data.js";
import { api } from "./api-client.js";
import { loadMenu } from "./menu-loader.js";
import { paintCart, paintProfile, buyButton } from "./header.js";
import { openTodaysSpecial } from "./todays-special.js";
import { openNotice } from "./site-notice.js";

/* ================= Helpers ================= */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
/* a photo uploaded in the admin is a full https link (Supabase Storage); the others are files under public/images */

/* ================= Popular drinks ================= */
let user = null; // the logged-in customer, once we know
const drinksGrid = $("#drinksGrid");
/* "Add"; once it's in the cart: − 1 + and a "View cart" button. Nothing while website ordering is off (menu-data.js) */
const drinkBuy = (d, qty) => !canOrderHere() ? "" : buyButton(d, qty) + (qty ? `<a class="drink-card-view-cart-link" href="orders.html#cart">View cart</a>` : "");
const drinkCard = (d, i) => `
    <article class="dcard" style="--i:${i % 4}">
      <div class="dcard__img">
        <img src="${photoSrc(d.img)}" alt="" loading="lazy" decoding="async" />
      </div>
      <h3>${d.name}</h3>
      ${d.desc ? `<p>${d.desc}</p>` : ""}
      ${stockNote(d) ? `<span class="item-stock-note">${stockNote(d)}</span>` : ""}
      <div class="dcard__foot">
        <div><b>₹${d.price}</b></div>
        <div class="buy" data-buy="${d.id}">${drinkBuy(d, user && getCart()[d.id])}</div>
      </div>
    </article>`;
function paintMenu() {
  drinksGrid.innerHTML = POPULAR.map((id) => menuNow().find((m) => m.id === id)).filter(Boolean).map(drinkCard).join("");
  /* Category circles: the menu page opens at that part, after login and table */
  $(".hero__actions a").textContent = canOrderHere() ? "Order now" : "View menu"; // website ordering off: the menu to look at
  $("#catsGrid").innerHTML = CATEGORIES.map(([id, label, photo]) => `<a class="cat-pick" href="orders.html?cat=${id}"><img src="${sectionPhoto(photo)}" alt="" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='${SECTION_PHOTO_MISSING}'" /><span>${label}</span></a>`).join("");
}
/* ================= Today's special (Monday and Wednesday, 11am to 4pm only) ================= */
/* the photo and the name open the menu at that dish */
const specialCard = (d, i) => `
    <article class="dcard" style="--i:${i % 4}">
      <a class="specials-home__dish" href="orders.html?dish=${d.id}"><div class="dcard__img"><img src="${photoSrc(d.img)}" alt="" decoding="async" /></div>
      <h3>${d.name}</h3></a>
      <div class="dcard__foot">
        <div class="specials-home__price">${priceNow(d) !== d.price ? `<s>₹${d.price}</s>` : ""}<b>₹${priceNow(d)}</b></div>
        <div class="buy" data-buy="${d.id}">${drinkBuy(d, user && getCart()[d.id])}</div>
      </div>
    </article>`;
function paintSpecials() {
  const box = $("#specials"), list = specialItems();
  box.hidden = !list.length;
  if (!list.length) { $("#specialsGrid").innerHTML = ""; return; }
  $("#specialsWhen").textContent = `${SPECIALS_DAYS}, ${SPECIALS_HOURS}.`;
  $("#specialsGrid").innerHTML = list.map(specialCard).join("");
}
let specialsShown = specialsOn();
setInterval(() => { if (specialsOn() !== specialsShown) { specialsShown = !specialsShown; paintMenu(); paintSpecials(); paintCart(getCart()); } }, 30_000); // appears at 11am, goes at 4pm

/* The café's name, phone, address and map link, as the owner saved them in the admin's Settings */
function paintCafe() {
  if (!CAFE) return;
  const phone = CAFE.phone ? `+91 ${CAFE.phone.slice(0, 5)} ${CAFE.phone.slice(5)}` : "";
  for (const el of $$("[data-cafe-phone]")) { el.href = `tel:+91${CAFE.phone}`; el.textContent = phone; }
  for (const el of $$("[data-cafe-call]")) el.href = `tel:+91${CAFE.phone}`;
  for (const el of $$("[data-cafe-address]")) el.textContent = CAFE.address;
  for (const el of $$("[data-cafe-maps]")) { if (CAFE.mapsLink) el.href = CAFE.mapsLink; }
  const footerName = $(".footer__brand .wordmark");
  if (footerName && CAFE.name) footerName.textContent = CAFE.name;
}

paintMenu(); // the starting menu straight away, then the Supabase one when it arrives
paintSpecials();
loadMenu().then((swapped) => { if (swapped) { paintMenu(); paintSpecials(); paintCafe(); paintCart(getCart()); } }); // the cart icon follows website ordering too

/* ================= Cart & likes ================= */
const toastEl = $("#toast");
let toastT;
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add("show");
  clearTimeout(toastT);
  toastT = setTimeout(() => toastEl.classList.remove("show"), 2400);
}
let customer;
/* Add buttons; a logged-in customer sees − 1 + for anything already in the cart */
function paintBuy(id) {
  const cart = getCart();
  $$(id ? `[data-buy="${id}"]` : "[data-buy]").forEach((box) => {
    const item = MENU.find((m) => m.id === box.dataset.buy);
    if (item) box.innerHTML = drinkBuy(item, user && cart[box.dataset.buy]);
  });
  paintCart(cart);
}
function readCustomer() {
  paintBuy();
  customer = api("me").then((r) => r.user).catch(() => null);
  customer.then((u) => { user = u; paintProfile(u); paintBuy(); });
}
readCustomer();
addEventListener("pageshow", (e) => { if (e.persisted) readCustomer(); });
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-qty]");
  if (!b) return;
  if (!canOrderHere()) return;
  const { id } = b.dataset, by = Number(b.dataset.qty);
  const loggedIn = await customer, cart = getCart();
  if (!loggedIn) {
    // login, then table, then the menu, with this item waiting in the cart
    cart[id] ||= 1;
    saveCart(cart);
    location.href = "orders.html";
    return;
  }
  const item = findItem(id);
  if (!item || (by > 0 && isOutOfStock(item))) return;
  const q = Math.min(Math.max((cart[id] || 0) + by, 0), mostYouCanOrder(item)); // never more than is left in stock
  if (q) cart[id] = q; else delete cart[id];
  saveCart(cart);
  paintBuy(id);
  const box = $(`[data-buy="${id}"]`);
  (box.querySelector(`[data-qty="${by}"]`) || box.querySelector("button")).focus({ preventScroll: true });
});
$("#subForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const form = e.currentTarget, input = $("#subEmail", form);
  if (!input.checkValidity() || !input.value) {
    form.classList.remove("err"); void form.offsetWidth; form.classList.add("err");
    input.focus();
    return;
  }
  input.value = "";
  toast("Thanks! You're on the list.");
});
/* ================= Header ================= */
const navLinks = $$(".nav a:not(.btn)");
const sections = navLinks.map((a) => $(a.getAttribute("href")));
function onScroll() {
  // the link whose section top most recently crossed 45% of the viewport (nav order != page order)
  let cur = -1, best = -Infinity;
  sections.forEach((s, i) => {
    const t = s ? s.getBoundingClientRect().top : Infinity;
    if (t < innerHeight * 0.45 && t > best) { best = t; cur = i; }
  });
  const prev = navLinks.findIndex((a) => a.classList.contains("active"));
  navLinks.forEach((a, i) => a.classList.toggle("active", i === cur));
  if (prev !== cur && !hovering) moveInd(navLinks[cur]);
  header.classList.toggle("scrolled", scrollY > 24);
}

/* sliding pill behind the nav links */
const header = $("#header"), navInd = $(".nav__ind");
let hovering = false;
function moveInd(link) {
  navLinks.forEach((a) => a.classList.toggle("lit", a === link));
  if (!link || !link.offsetWidth) { navInd.style.opacity = 0; return; }
  navInd.style.opacity = 1;
  navInd.style.width = `${link.offsetWidth}px`;
  navInd.style.transform = `translateX(${link.offsetLeft}px)`;
}
navLinks.forEach((a) => a.addEventListener("mouseenter", () => { hovering = true; moveInd(a); }));
$("#nav").addEventListener("mouseleave", () => { hovering = false; moveInd($(".nav a.active")); });
addEventListener("resize", () => moveInd($(".nav a.active")));
addEventListener("scroll", onScroll, { passive: true });
onScroll();

const burger = $("#burger"), nav = $("#nav");
burger.addEventListener("click", () => burger.setAttribute("aria-expanded", nav.classList.toggle("open")));
$$(".nav a").forEach((a) => a.addEventListener("click", () => { nav.classList.remove("open"); burger.setAttribute("aria-expanded", false); }));
document.addEventListener("click", (e) => {
  if (nav.classList.contains("open") && !e.target.closest("#nav, #burger")) {
    nav.classList.remove("open");
    burger.setAttribute("aria-expanded", false);
  }
});

/* ================= Reviews slider (3 cards, auto) ================= */
const revTrack = $("#revTrack");
if (revTrack) {
  const cards = [...revTrack.children], total = cards.length;
  cards.forEach((card) => { const copy = card.cloneNode(true); copy.setAttribute("aria-hidden", "true"); revTrack.appendChild(copy); });
  let idx = 0, timer;
  const stepSize = () => cards[0].offsetWidth + parseFloat(getComputedStyle(revTrack).columnGap);
  const place = (animate) => {
    revTrack.style.transition = animate ? "" : "none";
    revTrack.style.transform = `translateX(${-idx * stepSize()}px)`;
    if (!animate) void revTrack.offsetWidth;
  };
  revTrack.addEventListener("transitionend", (e) => { if (e.target === revTrack && idx >= total) { idx = 0; place(false); } });
  const play = () => { clearInterval(timer); timer = setInterval(() => { idx++; place(true); }, 3200); };
  const box = revTrack.parentElement;
  box.addEventListener("mouseenter", () => clearInterval(timer));
  box.addEventListener("mouseleave", play);
  addEventListener("resize", () => place(false));
  play();
}

/* ================= Reveal ================= */
const io = new IntersectionObserver((entries) => entries.forEach((e) => {
  if (!e.isIntersecting) return;
  e.target.classList.add("in");
  io.unobserve(e.target);
}), { rootMargin: "0px 0px -60px" });
$$("[data-reveal]").forEach((el) => io.observe(el));

/* ================= Opening: the bean splits ================= */
const intro = $("#intro");
const halves = $$(".intro__half");
const introBeans = $$(".intro__bean");
function tearEdge() {
  const pts = [];
  for (let y = 0; y <= 100; y += 2.5) pts.push(50 + Math.sin(y / 7) * 0.9 + rand(-1.4, 1.4));
  const edge = (dx) => pts.map((x, i) => `${(x + dx).toFixed(2)}% ${i * 2.5}%`).join(", ");
  halves[0].style.clipPath = `polygon(0% 0%, ${edge(0.25)}, 0% 100%)`;
  halves[1].style.clipPath = `polygon(100% 0%, ${edge(-0.25)}, 100% 100%)`;
}
function burst(container, count, spread) {
  for (let i = 0; i < count; i++) {
    const c = document.createElement("span");
    c.className = "crumb";
    const size = rand(4, 13);
    c.style.width = `${size}px`;
    c.style.height = `${size * rand(0.6, 1.1)}px`;
    container.appendChild(c);
    const ang = rand(0, Math.PI * 2), dist = rand(spread * 0.4, spread);
    c.animate([
      { transform: "translate(-50%, -50%) rotate(0deg)", opacity: 1 },
      { transform: `translate(${Math.cos(ang) * dist}px, ${Math.sin(ang) * dist + 60}px) rotate(${rand(-540, 540)}deg)`, opacity: 0 },
    ], { duration: rand(900, 1500), easing: "cubic-bezier(.15,.7,.3,1)", fill: "forwards" });
  }
}
const pageLoaded = new Promise((res) => {
  if (document.readyState === "complete") res();
  else addEventListener("load", res, { once: true });
  setTimeout(res, 4000);
});
function finishIntro() {
  document.body.classList.remove("intro-running");
  document.body.classList.add("intro-done");
}
async function runIntro() {
  if (reduceMotion || location.hash) { // coming back to a section: skip the opening
    intro.remove(); finishIntro(); return;
  }
  tearEdge();
  const bar = $("#introBar").animate([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }],
    { duration: 1400, easing: "cubic-bezier(.6,0,.2,1)", fill: "forwards" }).finished;
  await Promise.all([bar, pageLoaded, document.fonts ? document.fonts.ready : null]);
  intro.classList.add("splitting");
  introBeans.forEach((b) => b.animate(
    [{ transform: "rotate(0)" }, { transform: "rotate(-5deg)" }, { transform: "rotate(4deg)" }, { transform: "rotate(0)" }],
    { duration: 360, easing: "ease-in-out" }));
  await wait(360);
  burst($("#introCrumbs"), 24, Math.min(innerWidth * 0.3, 300));
  const crack = { duration: 500, easing: "cubic-bezier(.2,.8,.3,1)", fill: "forwards" };
  halves[0].animate([{ transform: "translateX(0)" }, { transform: "translateX(-3.5vw)" }], crack);
  halves[1].animate([{ transform: "translateX(0)" }, { transform: "translateX(3.5vw)" }], crack);
  await wait(560);
  finishIntro();
  const open = { duration: 1150, easing: "cubic-bezier(.7,0,.2,1)", fill: "forwards" };
  halves[0].animate([{ transform: "translateX(-3.5vw)" }, { transform: "translateX(-80vw) rotate(-5deg)" }], open);
  const last = halves[1].animate([{ transform: "translateX(3.5vw)" }, { transform: "translateX(80vw) rotate(5deg)" }], open);
  await last.finished;
  intro.remove();
}
/* the Today's special pop-up, once per visit, after the opening and with the real menu */
Promise.all([runIntro(), loadMenu()]).then(() => openNotice()).then(() => openTodaysSpecial()); // the notice first, once per visit
