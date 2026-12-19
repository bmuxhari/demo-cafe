/* Opens table QR codes in a new tab:
   "print": A4 sticker sheets, 2 stickers a page (each half an A4, with a cut line): the QR on the left and the
            café's offers on the right (Settings → QR sticker text); the print window opens by itself
            (choose "Save as PDF" there for a PDF file);
   "view":  one table's QR code shown large, to scan with a phone and check it opens the right table. */
import { tableQrSvg } from "./tableQrCodes"; // the link itself isn't printed: the QR carries it
import { parseStickerNote } from "./tableStickerNote";

const CAFE_NAME = "Demo Cafe";
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
// on the offers: a time like "11 AM" or an amount like "₹2,000" never breaks across two lines
const keepTogether = (s: string) => esc(s).replace(/(\d)\s+(AM|PM|am|pm)\b/g, "$1&nbsp;$2").replace(/₹\s+/g, "₹");

const STYLES = `
  * { box-sizing: border-box; margin: 0; padding: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; } /* print the sticker colours too */
  body { font-family: "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; color: #1b2a20; background: #efe9dd; }
  .sticker { display: flex; align-items: stretch; gap: 6mm; background: #fbf6ec; border-radius: 6mm; padding: 6mm; }
  .sticker .side { flex: none; display: flex; flex-direction: column; align-items: center; justify-content: space-between; text-align: center; }
  .sticker img.logo { width: 13mm; height: 13mm; border-radius: 50%; }
  .sticker .cafe { font-size: 14pt; font-weight: 800; letter-spacing: .02em; margin-top: 1mm; }
  .sticker .scan { font-size: 9pt; font-weight: 600; color: #4c6b55; text-transform: uppercase; letter-spacing: .18em; margin-top: .5mm; }
  .sticker .qr { background: #fff; padding: 3.5mm; border-radius: 3mm; line-height: 0; }
  .sticker .qr svg { width: 100%; height: 100%; }
  .sticker .table { font-size: 22pt; font-weight: 900; letter-spacing: .06em; }

  /* the offers: each block a heading, then its lines */
  .offers { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: center; gap: 4mm;
    border-left: .4mm dashed #d6cdbb; padding-left: 6mm; text-align: left; }
  .offer h3 { font-size: 12.5pt; font-weight: 800; color: #2f4a37; text-transform: uppercase; letter-spacing: .06em; margin-bottom: 1.5mm; }
  .offer p, .offer li { font-size: 11pt; line-height: 1.35; }
  .offer ul { list-style: none; display: grid; gap: 1.2mm; }
  .offer li { position: relative; padding-left: 4.5mm; }
  .offer li::before { content: ""; position: absolute; left: 0; top: .55em; width: 2mm; height: 2mm; border-radius: 50%; background: #d8833a; }
  .offer p { font-weight: 600; }
  .offer:last-child { padding: 3mm 3.5mm; border-radius: 3mm; background: #fde9d4; } /* the last block (the special) stands out */

  /* the A4 sheet: 2 stickers, one above the other, each inside a dashed cut line */
  @page { size: A4; margin: 0; }
  .page { width: 210mm; height: 297mm; padding: 10mm; display: grid; grid-template-rows: 1fr 1fr;
    gap: 0; background: #fff; margin: 0 auto 8mm; page-break-after: always; break-after: page; }
  .page:last-child { page-break-after: auto; break-after: auto; }
  .cell { border: .3mm dashed #b9b2a4; padding: 5mm; display: flex; }
  .cell .sticker { flex: 1; }
  .cell .qr { width: 62mm; height: 62mm; }
  .print-note { font-size: 11pt; text-align: center; padding: 6mm; color: #4c6b55; }
  @media print { body { background: #fff; } .page { margin: 0; } .print-note { display: none; } }

  /* one table, large, to test with a phone: the offers go under the QR */
  .view { min-height: 100vh; display: grid; place-items: center; padding: 24px; }
  .view .sticker { width: min(460px, 100%); flex-direction: column; gap: 14px; box-shadow: 0 10px 40px rgba(0,0,0,.12); padding: 28px 24px 24px; }
  .view .side { gap: 10px; }
  .view .qr { width: min(300px, 75vw); height: min(300px, 75vw); }
  .view .offers { border-left: 0; border-top: 1.5px dashed #d6cdbb; padding: 14px 0 0; }
  .view .offer h3 { font-size: 14px; } .view .offer p, .view .offer li { font-size: 14px; }
  .view .tip { font-size: 14px; color: #4c6b55; margin-top: 6px; text-align: center; }
  .view button { display: block; margin: 10px auto 0; font: inherit; font-weight: 700; padding: 10px 22px; border-radius: 99px; border: 0; background: #2f4a37; color: #fff; cursor: pointer; }
  @media print { .view { min-height: auto; } .view .tip, .view button { display: none; } .view .sticker { box-shadow: none; } }
`;

/* the offers beside the QR; nothing when the owner has left the text empty */
function offersHtml(note: string) {
  const blocks = parseStickerNote(note);
  if (!blocks.length) return "";
  return `<div class="offers">${blocks.map((block) => {
    let body = "", bullets: string[] = [];
    const flush = () => { if (bullets.length) body += `<ul>${bullets.join("")}</ul>`; bullets = []; };
    for (const line of block.lines) {
      if (line.isBullet) bullets.push(`<li>${keepTogether(line.text)}</li>`);
      else { flush(); body += `<p>${keepTogether(line.text)}</p>`; }
    }
    flush();
    return `<section class="offer"><h3>${keepTogether(block.heading)}</h3>${body}</section>`;
  }).join("")}</div>`;
}

async function sticker(table: number, note: string, extra = "") {
  return `<div class="sticker">
    <div class="side">
      <div><img class="logo" src="${esc(`${window.location.origin}/images/logo.png`)}" alt="" />
        <p class="cafe">${CAFE_NAME}</p><p class="scan">Scan to order</p></div>
      <div class="qr" role="img" aria-label="QR code for table ${table}">${await tableQrSvg(table)}</div>
      <p class="table">TABLE ${table}</p>
    </div>${offersHtml(note)}${extra}
  </div>`;
}

async function buildPage(tables: number[], mode: "print" | "view", note: string) {
  let body: string;
  if (mode === "view") {
    const table = tables[0];
    body = `<main class="view">${await sticker(table, note, `<div>
      <p class="tip">Scan this with your phone: it should open the menu for Table ${table}.</p>
      <button type="button" onclick="print()">Print this QR</button></div>`)}</main>`;
  } else {
    const pages: string[] = [];
    for (let i = 0; i < tables.length; i += 2) {
      const cells = await Promise.all(tables.slice(i, i + 2).map(async (t) => `<div class="cell">${await sticker(t, note)}</div>`));
      pages.push(`<section class="page">${cells.join("")}</section>`);
    }
    body = `<p class="print-note">Choose "Save as PDF" as the printer to keep a PDF. Cut along the dashed lines.</p>${pages.join("")}`;
  }
  const title = mode === "view" ? `Table ${tables[0]} QR` : tables.length === 1 ? `Table ${tables[0]} QR sticker` : `${CAFE_NAME} table QR stickers`;
  // the print window opens by itself once the logo has loaded
  const autoPrint = mode === "print" ? `<script>addEventListener("load", () => setTimeout(print, 300));</script>` : "";
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${esc(title)}</title><style>${STYLES}</style></head><body>${body}${autoPrint}</body></html>`;
}

/* Opens the tab at once (so the browser doesn't block it as a pop-up), then fills it in. Returns false if it was blocked.
   note: the offers text from Settings ("" for none). */
export function openTableQr(tables: number[], mode: "print" | "view", note: string) {
  const tab = window.open("about:blank", "_blank");
  if (!tab) return false;
  buildPage(tables, mode, note).then((html) => {
    const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    tab.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }).catch(() => { tab.document.body.textContent = "We couldn't make the QR code. Please close this tab and try again."; });
  return true;
}

export { buildPage as buildTableQrPage }; // for tests
