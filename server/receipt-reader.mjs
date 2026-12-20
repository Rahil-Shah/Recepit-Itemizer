// @ts-check
// Reads a receipt photo, and does not take the first answer on trust.
//
// The model transcribes; server/receipt-reconcile.mjs does the sums. If the
// lines do not come to the printed total, something was misread, so the photo
// goes back with the size of the gap and a list of the usual causes, up to
// MAX_READS reads. Most receipts balance on the first, so the extra calls
// are only spent on the ones that would otherwise have been wrong.

import { ROW_KINDS, reconcileReceipt } from "./receipt-reconcile.mjs";

/**
 * @typedef {import("./receipt-reconcile.mjs").Reading} Reading
 * @typedef {import("./receipt-reconcile.mjs").Receipt} Receipt
 *
 * @typedef {object} Question
 * @property {string} prompt
 * @property {object} schema
 * @property {number} temperature
 * @property {boolean} escalate Use the stronger model.
 * @property {number} timeoutMs
 *
 * @typedef {(question: Question) => Promise<Reading>} Ask
 */

export const MAX_READS = 3;
// Calls that came back with nothing (a busy model, a timeout) are counted on
// their own, so that a bad moment at Gemini does not cost a receipt its last read.
export const MAX_FAILURES = 3;
// No new read starts after this long. The function hosting this is stopped at
// 120 seconds (vercel.json), and a receipt that is a little off is worth more
// than a timeout.
const NEW_READ_DEADLINE_MS = 60_000;
const TOTAL_DEADLINE_MS = 105_000;
// A read normally takes a few seconds, and a long receipt perhaps fifteen. One
// that has taken this long is stuck, and the time is better spent on another.
const READ_TIMEOUT_MS = 40_000;
const SLOW_READ_TIMEOUT_MS = 75_000;
// Long enough for a busy moment to pass, short enough not to be noticed.
const RETRY_PAUSE_MS = 1_500;

/** What counts as a receipt, for this prompt and for server/receipt-photo.mjs. */
export const IS_RECEIPT_RULES = `It is true for any proof of purchase that shows what was charged: a store or restaurant receipt, a bill, an invoice, a card payment slip, or a screenshot of an order confirmation. It stays true when the photo is blurry, creased, cropped or partly covered. It is false when there is no such document in the photo: a person, food, a product, a room, scenery, a menu, a shelf price tag, a blank page.`;
