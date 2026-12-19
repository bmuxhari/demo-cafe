/* Each table's ordering link and its QR code, for the stickers on the tables.
   The QR codes are made here in the browser (the "qrcode" package), so the links are never sent to another website. */

// The live site the stickers point to. A QR code made while the admin is open on this computer (localhost or the
// café Wi-Fi) must still open the live site on a customer's phone. VITE_SITE_URL in .env changes it (e.g. your own domain).
const LIVE_SITE = "https://efac-pohs.vercel.app";
const isThisComputer = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(window.location.hostname);
export const SITE_URL = (import.meta.env.VITE_SITE_URL || (isThisComputer ? LIVE_SITE : window.location.origin)).replace(/\/+$/, "");

/* Each table's secret code (027_qr-ordering.sql). The sticker's link carries it, so while website ordering is off
   (Settings) an order can only come from someone who scanned the table. readTables (useTablesData.ts) fills this in. */
let tableQrKeys: Record<number, string> = {};
export const setTableQrKeys = (keys: Record<number, string>) => { tableQrKeys = keys; };

export const orderLinkFor = (table: number) => `${SITE_URL}/orders.html?table=${table}${tableQrKeys[table] ? `&key=${tableQrKeys[table]}` : ""}`;

/* the QR code as an SVG picture: sharp at any size, on screen and on paper.
   The QR package loads only when a QR code is asked for, so the rest of the admin stays quick to open. */
export async function tableQrSvg(table: number) {
  const { default: QRCode } = await import("qrcode");
  return QRCode.toString(orderLinkFor(table), {
    type: "svg",
    errorCorrectionLevel: "M", // still scans with a small scratch or stain on the sticker
    margin: 0,
    color: { dark: "#1b2a20", light: "#ffffff" }, // near-black on white: the contrast phone cameras need
  });
}
