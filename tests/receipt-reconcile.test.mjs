// How printed lines become items that add up (server/receipt-reconcile.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeItemCode, parsePrintedAmount, reconcileReceipt } from "../server/receipt-reconcile.mjs";

const row = (text, amount, extra = {}) => ({ itemCode: null, text, quantity: null, amount, kind: "item", appliesTo: "item", lowConfidence: false, ...extra });
const read = (rows, figures) => reconcileReceipt({ isReceipt: true, storeName: "Store", rows, subtotal: null, taxes: [], total: null, tip: null, amountPaid: null, ...figures });
/** [name, what was paid], the way the app shows it. */
const paid = (receipt) => receipt.items.map((item) => [item.name, Math.round((item.price - item.discount) * 100) / 100]);

test("amounts are read the ways receipts print them", () => {
  const cases = [
    ["4.99", 499, false],
    ["$1,299.99", 129999, false],
    ["6.00-", 600, true],
    ["6.00-E", 600, true],
    ["$2.90 -", 290, true],
    ["-$4.00", 400, true],
    ["−4.00", 400, true],
    ["(1.50)", 150, true],
    [".91", 91, false],
    ["$.52", 52, false],
    ["3,49", 349, false],
    ["12", 1200, false],
    ["4.99 E", 499, false],
    [-2.5, 250, true]
  ];
  for (const [text, cents, minus] of cases) assert.deepEqual(parsePrintedAmount(text), { cents, minus }, String(text));
  for (const nothing of ["", null, undefined, "FREE", NaN, "9".repeat(20)]) assert.equal(parsePrintedAmount(nothing), null, String(nothing));
});

test("item codes are digits, leading zeros kept, and nothing else", () => {
  assert.equal(normalizeItemCode(" 007874203922 "), "007874203922");
  assert.equal(normalizeItemCode(1937492), "1937492");
  for (const junk of ["null", "12", "A123456", null, undefined, {}]) assert.equal(normalizeItemCode(junk), null);
});
