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

test("the comparison catches a missing line, an extra one, and names on the wrong prices", () => {
  const expected = [["GREEN GRAPES", 6.89], ["BANANAS", 1.49]];
  assert.deepEqual(compareLines([["Green Grapes", 6.89], ["Bananas", 1.49]], expected), []);
  assert.equal(compareLines([["Green Grapes", 6.89]], expected).length, 1);
  assert.equal(compareLines([["Green Grapes", 6.89], ["Bananas", 1.49], ["Discount", -4]], expected).length, 1);
  assert.equal(compareLines([["Bananas", 6.89], ["Green Grapes", 1.49]], expected).length, 4);
  assert.ok(isSameLabel("ORG YEL CNIO", "Org Yel Onio"));
  assert.ok(!isSameLabel("SOUR CREAM", "SOUR PATCH KIDS"));
});
