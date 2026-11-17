// Limits and checks shared by every route that writes a receipt, a person or
// a rent entry, so the app, the share links and the MCP tools hold a payload
// to the same rules.

export const MAX_LINES = 500;
export const MAX_PEOPLE = 100;
export const MAX_ASSIGNMENTS = 5000;
export const MAX_TEXT_LENGTH = 200;
// DECIMAL(10,2) tops out at 99,999,999.99; stay well inside it.
export const MAX_AMOUNT = 1e8;
// How many people one account may split with (the owner included).
export const MAX_PEOPLE_PER_ACCOUNT = 10;
// Must match Domain.AssignmentMode in src/domain/models.ts.
export const ASSIGNMENT_MODES = new Set(["equal", "percentage", "amount"]);
// Receipt photos are stored as base64. The browser downscales before sending
// (see ReceiptImageService), so anything beyond ~8mb of base64 (~6mb of image)
// is well past a legible receipt photo and gets rejected rather than stored.
export const MAX_IMAGE_CHARS = 8 * 1024 * 1024;
const IMAGE_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);
const IMAGE_DATA_URL_RE = /^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/;

/** A Decimal (or null) from Prisma as a plain number (or null). */
export const toNumber = (value) => (value === null || value === undefined ? null : Number(value));

/** A Date as the calendar day it names in UTC: "YYYY-MM-DD". */
export const isoDate = (date) => date.toISOString().slice(0, 10);

// Splits a data: URL into the pieces the columns hold, or returns null when it
// isn't an image data URL this server is willing to store.
export function parseImageDataUrl(value) {
  const match = IMAGE_DATA_URL_RE.exec(value);
  if (!match) return null;
  const [, mimeType, data] = match;
  if (!IMAGE_MIME_TYPES.has(mimeType) || data.length === 0) return null;
  return { mimeType, data };
}

// Thrown from inside a transaction to roll it back and answer with `status`.
export class BadRequestError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

// Only accept values the Decimal columns can actually hold. Infinity (which
// JSON.parse happily produces from 1e999) used to reach Postgres as a numeric
// infinity and come back out as null, silently corrupting the stored total;
// anything over the column's range threw a 500 instead.
export function isStorableAmount(value) {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) < MAX_AMOUNT;
}

export function isShortString(value) {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_TEXT_LENGTH;
}

/**
 * A "YYYY-MM-DD" calendar date as a Date at UTC midnight, or null when the
 * value is not a real day (2026-02-31, a timestamp, anything else).
 */
export function parseCalendarDate(value) {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date;
}
