/* The offers printed on every table's QR sticker, edited by the owner in Settings (026_qr-sticker-note.sql).
   Plain text: a blank line starts a new block, the first line of a block is its heading, a line starting with
   "- " is a bullet, any other line is printed as it is. */

export const STICKER_NOTE_MAX = 1200;

// the agreed wording; used until 026_qr-sticker-note.sql has been run (then the saved text is used)
export const DEFAULT_STICKER_NOTE = `Loyalty rewards
- Every order earns a star in its range: Reward 249 (₹249 to ₹498), Reward 499 (₹499 to ₹998), Reward 999 (₹999 to ₹1,998) or Reward 1999 (₹1,999 and above).
- Collect 5 stars in one range within a month, and your next order in that range gets a coin toss or a spin for a free treat.
- First order of ₹3,999 or more: 10% off, or a spin.`;

export type StickerLine = { text: string; isBullet: boolean };
export type StickerBlock = { heading: string; lines: StickerLine[] };

export function parseStickerNote(note: string): StickerBlock[] {
  return note.replace(/\r\n?/g, "\n").split(/\n\s*\n/)
    .map((block) => block.split("\n").map((line) => line.trim()).filter(Boolean))
    .filter((lines) => lines.length > 0)
    .map(([heading, ...rest]) => ({
      heading: heading.replace(/^-\s+/, ""),
      lines: rest.map((line) => (/^[-•]\s+/.test(line) ? { text: line.replace(/^[-•]\s+/, ""), isBullet: true } : { text: line, isBullet: false })),
    }));
}
