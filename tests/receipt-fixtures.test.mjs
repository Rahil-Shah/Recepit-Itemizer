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

for (const { name, expected, replies } of fixtures) {
  test(`${name}: ${expected.shows}`, async () => {
    const answers = replies();
    const read = readReceipt(async () => answers.shift(), { log() {} });
    if (expected.isReceipt === false) {
      await assert.rejects(read, NotAReceiptError);
      return;
    }
    // The answer key itself has to add up, or it proves nothing.
    const cents = expected.lines.reduce((sum, [, amount]) => sum + Math.round(amount * 100), Math.round(expected.tax * 100));
    assert.equal(cents, Math.round(expected.total * 100));
    assert.deepEqual(matchReceipt(await read, expected), []);
  });
}
