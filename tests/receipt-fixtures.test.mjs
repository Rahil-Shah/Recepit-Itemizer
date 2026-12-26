// The example receipts, from the model's recorded answers to the final lines.
// The same photos go through the whole app in tests/e2e.
import test from "node:test";
import assert from "node:assert/strict";
import { compareLines, isSameLabel, matchReceipt, receiptFixtures } from "./helpers/receipt-fixtures.mjs";
import { NotAReceiptError, readReceipt } from "../server/receipt-reader.mjs";

const fixtures = receiptFixtures();

test("there are receipts to check, and photos of something else", () => {
  assert.ok(fixtures.filter((fixture) => fixture.expected.lines).length >= 7);
  assert.ok(fixtures.filter((fixture) => fixture.expected.isReceipt === false).length >= 2);
});
