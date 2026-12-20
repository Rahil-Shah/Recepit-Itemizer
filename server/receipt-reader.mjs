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

export const READ_PROMPT = `You transcribe photos of receipts. Copy what is printed. Do not calculate, correct or explain anything.

FIRST decide isReceipt. ${IS_RECEIPT_RULES} When false, describe what you see in documentType, and return an empty rows list and null amounts.

THEN list every printed line that carries an amount, from the first item down to the total, one row per line, in the order printed. Never merge lines, never skip one, and never add one that is not there. If the same item is printed three times, that is three rows.

Work across one printed line at a time: its code, its words, its amount. The paper is often curled or tilted, so an amount can sit a little above or below its own words. The first name goes with the first amount, the second with the second, and so on down; never pair a name with its neighbour's amount.

itemCode: the product code on that line (SKU, UPC, PLU), digits only, keeping leading zeros. null when none is printed.
text: the line's words as printed, without the item code and the amount. Copy a line that has no words, only codes ("/ 1937492"), as it is. Never fill in a product name that is not printed on that line.
quantity: the quantity detail printed with an item, copied as is: "3 @ $2.99", "2.55 lb @ 0.55 /lb". It may be on the line above or below. null when there is none.
crossedOut: an old price printed with a line struck through it, beside or below the price that was charged. null when there is none.
amount: the line's amount copied character for character, INCLUDING any minus sign before or after it. "6.00-E" is "6.00-". "$2.90 -" is "2.90-". "(1.50)" is "(1.50)". The minus sign matters more than anything else on the line: look for it at the end of every amount.
When a line shows two prices and one is struck through, the struck one goes in crossedOut and the other in amount.
kind:
- "item": a product or service that was sold. For a weighed or multiple item ("2 @ 1.99 ea"), the amount is the price charged for the whole line; the "2 @ 1.99 ea" detail goes in quantity, never in the text and never as a row of its own.
- "discount": money taken off. A coupon, instant savings, a promotion, a percentage off, a comped dish. Many stores print it on the line right below the item, sometimes with only a code: "0000388735 / 1937492   6.00-" is a discount.
- "note": an amount printed only for information. "YOUR SAVINGS 2.99", "Regular Price $4.79", "You saved".
- "void": a cancelled entry, such as the line under "** VOIDED ENTRY **". Often no amount is printed on it: keep the row and give the amount as "". Never copy the amount from the item it cancels.
- "fee": something charged that is not a product. Service charge, delivery, bag fee, bottle deposit.
appliesTo: for a discount, "item" when it belongs to the item above it, "order" when it is taken off the whole purchase. Otherwise "item".
lowConfidence: true when the line is hard to read and you are guessing.

Items printed with a price of 0.00 are still rows.
Do NOT make rows for: subtotal, tax, total, tip, balance, cash, card or gift card payments, change, points, item counts, or the summary of savings at the bottom.

If the receipt shows no items at all, only totals, return an empty rows list.

LAST, copy the figures at the end, again leaving out crossed-out ones:
subtotal: the subtotal, or null if none is printed.
taxes: the amount of each tax line above the total. If the same tax is printed again further down, list it once.
total: the total or balance due, before a tip that is added after it.
tip: the tip or gratuity that was charged. null when there is none. Suggested tips ("18% is $4.20") are not charged.
amountPaid: the final amount charged when it differs from the total, for example after a tip. Not the cash handed over. Otherwise null.

Answer with one JSON object:
{"isReceipt": true, "documentType": "store receipt", "storeName": "Store or null", "rows": [{"itemCode": "1234567", "text": "ITEM", "quantity": null, "crossedOut": null, "amount": "4.99", "kind": "item", "appliesTo": "item", "lowConfidence": false}], "subtotal": "0.00", "taxes": ["0.00"], "total": "0.00", "tip": null, "amountPaid": null}`;

const nullableText = { type: "STRING", nullable: true };

/** The reply's shape, in the schema dialect generateContent takes. */
export const READ_SCHEMA = {
  type: "OBJECT",
  properties: {
    isReceipt: { type: "BOOLEAN" },
    documentType: { type: "STRING" },
    storeName: nullableText,
    rows: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          itemCode: nullableText,
          text: { type: "STRING" },
          quantity: nullableText,
          crossedOut: nullableText,
          amount: { type: "STRING" },
          kind: { type: "STRING", enum: ROW_KINDS },
          appliesTo: { type: "STRING", enum: ["item", "order"] },
          lowConfidence: { type: "BOOLEAN" }
        },
        required: ["itemCode", "text", "quantity", "crossedOut", "amount", "kind", "appliesTo", "lowConfidence"],
        propertyOrdering: ["itemCode", "text", "quantity", "crossedOut", "amount", "kind", "appliesTo", "lowConfidence"]
      }
    },
    subtotal: nullableText,
    taxes: { type: "ARRAY", items: { type: "STRING" } },
    total: nullableText,
    tip: nullableText,
    amountPaid: nullableText
  },
  required: ["isReceipt", "documentType", "storeName", "rows", "subtotal", "taxes", "total", "tip", "amountPaid"],
  propertyOrdering: ["isReceipt", "documentType", "storeName", "rows", "subtotal", "taxes", "total", "tip", "amountPaid"]
};

/** The photo is not of a receipt. */
export class NotAReceiptError extends Error {
  /** @param {unknown} documentType What the photo shows instead. */
  constructor(documentType) {
    super("This photo doesn't look like a receipt.");
    this.name = "NotAReceiptError";
    this.documentType = String(documentType ?? "").slice(0, 80);
  }
}

/** It is a receipt, but nothing on it could be read. */
export class UnreadableReceiptError extends Error {
  constructor() {
    super("No items could be read from this receipt.");
    this.name = "UnreadableReceiptError";
  }
}

/** @param {number} value */
const money = (value) => Math.abs(value).toFixed(2);

/**
 * @param {Reading} reading
 * @param {Receipt} receipt A mismatch.
 */
function secondLookPrompt(reading, receipt) {
  const { check } = receipt;
  const direction = check.difference > 0 ? "more than" : "less than";
  return `${READ_PROMPT}

You have already read this photo once, and the reading does not add up. Its lines and tax come to ${check.itemsTotal.toFixed(2)}, which is ${money(check.difference)} ${direction} the printed total of ${check.printedTotal?.toFixed(2)}. At least one row or figure is wrong.

Read the photo again from the top and compare it with the first reading below. Look for:
- a line that was skipped, or one listed twice
- a price copied from the line above or below it, or a misread digit
- a minus sign that was missed, or a discount listed as an item
- an old price that is struck through, copied as the amount instead of the lower price that was charged
- a tax line, tip or fee that was left out
- a total or subtotal that was misread
${suspectLines(receipt)}
First reading:
${JSON.stringify({ rows: reading.rows, subtotal: reading.subtotal, taxes: reading.taxes, total: reading.total, tip: reading.tip, amountPaid: reading.amountPaid })}

Return the complete corrected transcription in the same format, copying only what is printed. Do not change a price just to make the sum work.`;
}

/**
 * Rows whose amount is exactly the gap, or half of it: usually the culprit.
 *
 * @param {Receipt} receipt
 */
function suspectLines(receipt) {
  const cents = Math.round(Math.abs(receipt.check.difference) * 100);
  /** @param {number} amount */
  const names = (amount) =>
    receipt.items
      .filter((item) => Math.round(Math.abs(item.price) * 100) === amount)
      .map((item) => `"${item.name} ${Math.abs(item.price).toFixed(2)}"`);
  const same = names(cents);
  const half = cents % 2 === 0 ? names(cents / 2) : [];
  return [
    same.length > 0 ? `- the gap is exactly the amount of ${same.join(" and ")}: check whether that line is really printed that many times, each with its own amount, or is a void or a note\n` : "",
    half.length > 0 ? `- the gap is exactly twice the amount of ${half.join(" and ")}: check whether that is money taken off\n` : ""
  ].join("");
}

/** @param {Receipt} receipt */
const gap = (receipt) => (receipt.check.status === "balanced" ? 0 : Math.abs(receipt.check.difference));

/** @param {unknown} error */
const isRetryable = (error) => error instanceof Error && "retryable" in error && error.retryable === true;

/** @param {number} ms */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Read a receipt photo into items that have been checked against its total.
 *
 * `ask({ prompt, schema, temperature, escalate, timeoutMs })` sends the photo
 * and a prompt to the model and resolves to the parsed JSON reply. When it
 * fails it throws; an error with `retryable: true` (a busy model, a timeout, a
 * garbled reply) is tried again, up to MAX_FAILURES, and any other ends the
 * reading.
 *
 * @param {Ask} ask
 * @param {{ now?: () => number, log?: (line: string) => void, pause?: (ms: number) => Promise<unknown> }} [options]
 * @returns {Promise<Receipt>}
 */
export async function readReceipt(ask, { now = Date.now, log = console.log, pause = sleep } = {}) {
  const started = now();
  /** @type {Receipt | null} */
  let best = null;
  /** @type {Receipt | null} */
  let totalOnly = null;
  /**
   * The first reading that did not add up, until it has been sent back once.
   * @type {{ reading: Reading, receipt: Receipt } | null}
   */
  let toCorrect = null;
  /** @type {unknown} */
  let failure = null;
  let escalate = false;
  let reads = 0;
  let failures = 0;

  while (reads < MAX_READS && failures < MAX_FAILURES) {
    if (failure) await pause(RETRY_PAUSE_MS);
    const elapsed = now() - started;
    if (reads + failures > 0 && elapsed > NEW_READ_DEADLINE_MS) break;

    // Two misreadings in, a stronger model is worth its price and its wait. A
    // model that just failed is usually busy or out of quota, which are both
    // counted per model, so then it is simply the other one's turn.
    escalate = failure ? !escalate : reads === MAX_READS - 1;
    // Shown its own mistake once, and only once: a model that has defended a
    // misreading twice does better without it in front of it.
    const correcting = toCorrect;

    /** @type {Reading} */
    let reading;
    try {
      reading = await ask({
        prompt: correcting ? secondLookPrompt(correcting.reading, correcting.receipt) : READ_PROMPT,
        schema: READ_SCHEMA,
        // Asking the same question at zero again would get the same answer.
        temperature: reads === 0 || correcting ? 0 : 0.6,
        escalate,
        timeoutMs: Math.min(escalate ? SLOW_READ_TIMEOUT_MS : READ_TIMEOUT_MS, TOTAL_DEADLINE_MS - elapsed)
      });
      failure = null;
    } catch (error) {
      failure = error;
      failures += 1;
      log(`Receipt read ${reads + 1} failed: ${error instanceof Error ? error.message : error}`);
      if (!isRetryable(error)) break;
      continue;
    }

    reads += 1;
    toCorrect = null;

    if (reading?.isReceipt === false) {
      if (best || totalOnly) break;
      throw new NotAReceiptError(reading.documentType);
    }

    const receipt = reconcileReceipt(reading);
    const { status, difference } = receipt.check;
    log(`Receipt read ${reads}: ${receipt.items.length} items, ${status}, off by ${difference}`);
    if (status === "total-only") {
      // Two reads that both find no items mean there are none.
      if (totalOnly) break;
      totalOnly = receipt;
    } else if (receipt.items.length > 0) {
      if (!best || gap(receipt) < gap(best)) best = receipt;
      // Without a printed total there is nothing to check a second read against.
      if (status !== "mismatch") break;
      if (!correcting) toCorrect = { reading, receipt };
    }
  }

  const receipt = best ?? totalOnly;
  if (!receipt) throw failure ?? new UnreadableReceiptError();
  receipt.check.reads = reads;
  return receipt;
}
