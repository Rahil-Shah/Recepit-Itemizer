// server/label-key.mjs is a port of the browser's own keys. A name saved by an
// assistant is only found again if both make the same string.
import test from "node:test";
import assert from "node:assert/strict";
import { codeKey, labelKey, storeKey } from "../server/label-key.mjs";
import { loadReceiptRing } from "./helpers/load-bundle.mjs";

const { ReceiptRing } = loadReceiptRing();
const normalizer = new ReceiptRing.Services.LabelNormalizerService();

test("a label files under the same key here as in the browser", () => {
  for (const label of [
    "GV SHRD MOZZ 8Z",
    "  gv, shrd. mozz  8 OZ ",
    "ORG BNNA 4011",
    "BNLS CHKN BRST 2.5LB",
    "MILK 2% 1GAL",
    "2 @ 1.99 YOGURT",
    "YOGURT X 3",
    "3X SODA 12PK",
    "#4 COMBO (LARGE)",
    "*SALE* Bread!",
    "COKE12OZ",
    "00123456 TOWELS",
    "12 EGGS",
    "Crème fraîche",
    "8 OZ",
    ""
  ]) {
    assert.equal(labelKey(label), normalizer.keyFor(label), JSON.stringify(label));
  }
  assert.equal(labelKey("GV SHRD MOZZ 8Z"), "gv shrd mozz");
});

test("item codes and stores file under the same keys too", () => {
  const store = new ReceiptRing.Services.ItemAliasStoreService(normalizer);
  for (const name of ["Trader Joe's", "  WHOLE   Foods ", ""]) assert.equal(storeKey(name), store.storeKeyFor(name));
  for (const code of ["0012345", "12345", "0", "000"]) assert.equal(codeKey(code), store.codeKeyFor(code));
});
