// When a photo is read again, and when it is not (server/receipt-reader.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { MAX_FAILURES, MAX_READS, NotAReceiptError, READ_SCHEMA, UnreadableReceiptError, readReceipt } from "../server/receipt-reader.mjs";
import { ROW_KINDS } from "../server/receipt-reconcile.mjs";

const reading = (prices, total, extra = {}) => ({
  isReceipt: true,
  storeName: "Store",
  rows: prices.map((amount, index) => ({ itemCode: null, text: `THING ${"ABCDEFG"[index]}`, quantity: null, amount, kind: "item", appliesTo: "item", lowConfidence: false })),
  subtotal: null,
  taxes: [],
  total,
  tip: null,
  amountPaid: null,
  ...extra
});
const busy = () => Object.assign(new Error("busy"), { retryable: true });

/** Reads with each answer in turn, recording what was asked and any waiting. */
async function run(answers, clock = [0]) {
  const asked = [];
  const pauses = [];
  let tick = 0;
  const ask = async (question) => {
    asked.push(question);
    const answer = answers[asked.length - 1];
    if (answer instanceof Error) throw answer;
    return answer;
  };
  const options = { log() {}, pause: async (ms) => pauses.push(ms), now: () => clock[Math.min(tick++, clock.length - 1)] };
  const result = await readReceipt(ask, options).catch((error) => error);
  return { result, asked, pauses };
}

test("a receipt that adds up is read once", async () => {
  const { result, asked } = await run([reading(["4.00", "3.00"], "7.00")]);
  assert.equal(result.check.status, "balanced");
  assert.equal(result.check.reads, 1);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].temperature, 0);
  assert.equal(asked[0].escalate, false);
  assert.equal(asked[0].schema, READ_SCHEMA);
});

test("one that does not is sent back with the gap and the likely culprit", async () => {
  const { result, asked } = await run([reading(["4.00", "3.00", "3.00"], "7.00"), reading(["4.00", "3.00"], "7.00")]);
  assert.equal(result.check.status, "balanced");
  assert.equal(result.check.reads, 2);
  assert.match(asked[1].prompt, /come to 10\.00, which is 3\.00 more than the printed total of 7\.00/);
  assert.match(asked[1].prompt, /gap is exactly the amount of "THING B 3\.00" and "THING C 3\.00"/);
  assert.match(asked[1].prompt, /First reading:/);
});

test("a gap of twice a price points at a missed minus sign", async () => {
  const { asked } = await run([reading(["9.00", "2.00"], "7.00"), reading(["9.00", "2.00-"], "7.00")]);
  assert.match(asked[1].prompt, /exactly twice the amount of "THING B 2\.00"/);
});

test("the third read starts clean on the stronger model, and the closest answer wins", async () => {
  const { result, asked } = await run([reading(["9.00"], "7.00"), reading(["7.50"], "7.00"), reading(["8.00"], "7.00")]);
  assert.equal(asked.length, MAX_READS);
  assert.equal(asked[2].escalate, true);
  assert.ok(asked[2].temperature > 0);
  assert.doesNotMatch(asked[2].prompt, /First reading:/);
  assert.equal(result.check.status, "mismatch");
  assert.equal(result.check.difference, 0.5);
  assert.equal(result.check.reads, 3);
});

test("with no total printed there is nothing to check, so one read is enough", async () => {
  const { result, asked } = await run([reading(["4.00"], null)]);
  assert.equal(result.check.status, "unverified");
  assert.equal(asked.length, 1);
});

test("a photo of something else is refused at once", async () => {
  const { result, asked } = await run([{ isReceipt: false, documentType: "a cat", rows: [] }]);
  assert.ok(result instanceof NotAReceiptError);
  assert.equal(result.documentType, "a cat");
  assert.equal(asked.length, 1);
});

test("but not once an earlier read found a receipt in it", async () => {
  const { result } = await run([reading(["9.00"], "7.00"), { isReceipt: false }]);
  assert.equal(result.check.status, "mismatch");
});

test("a receipt with no items is looked at twice before it is taken to have none", async () => {
  const slip = reading([], "15.73", { taxes: ["0.83"] });
  const { result, asked } = await run([slip, slip]);
  assert.equal(asked.length, 2);
  assert.equal(result.check.status, "total-only");
  assert.equal(result.items[0].price, 14.9);

  const found = await run([slip, reading(["15.73"], "15.73")]);
  assert.equal(found.result.check.status, "balanced");
});

test("nothing legible at all is an error, after every attempt", async () => {
  const { result, asked } = await run([reading([], null), reading([], null), reading([], null)]);
  assert.ok(result instanceof UnreadableReceiptError);
  assert.equal(asked.length, MAX_READS);
});

test("a busy moment does not cost a receipt its read on the stronger model", async () => {
  const { result, asked } = await run([reading(["9.00"], "7.00"), busy(), reading(["8.00"], "7.00"), reading(["7.00"], "7.00")]);
  assert.equal(result.check.status, "balanced");
  assert.equal(result.check.reads, 3);
  assert.deepEqual(asked.map((question) => question.escalate), [false, false, true, true]);
  // The mistake is still pointed out, by whichever model gets to answer.
  assert.match(asked[2].prompt, /First reading:/);

  // Reads and failures together still come to an end.
  const off = reading(["9.00"], "7.00");
  const worst = await run([busy(), off, busy(), off, off, off, off, off]);
  assert.equal(worst.asked.length, 5);
  assert.equal(worst.result.check.status, "mismatch");
});

test("a busy model is given a moment, then the other one is asked", async () => {
  const { result, asked, pauses } = await run([busy(), busy(), reading(["7.00"], "7.00")]);
  assert.equal(result.check.status, "balanced");
  assert.deepEqual(asked.map((question) => question.escalate), [false, true, false]);
  assert.equal(pauses.length, 2);
});

test("every attempt failing reports the last failure", async () => {
  const last = busy();
  const { result, asked } = await run([busy(), busy(), last]);
  assert.equal(result, last);
  assert.equal(asked.length, MAX_FAILURES);
});

test("a refusal that would only be repeated is not repeated", async () => {
  const refused = new Error("bad key");
  const { result, asked } = await run([refused]);
  assert.equal(result, refused);
  assert.equal(asked.length, 1);
});

test("a failure after a usable read keeps what there is", async () => {
  const { result } = await run([reading(["9.00"], "7.00"), new Error("bad key")]);
  assert.equal(result.check.status, "mismatch");
  assert.equal(result.check.reads, 1);
});

test("no new read is started once a minute has gone", async () => {
  const { result, asked } = await run([reading(["9.00"], "7.00")], [0, 0, 61_000]);
  assert.equal(asked.length, 1);
  assert.equal(result.check.status, "mismatch");
});

test("the schema asks for every field it lists, in order", () => {
  const check = (schema) => {
    if (schema.type === "OBJECT") {
      const names = Object.keys(schema.properties);
      assert.deepEqual(schema.required, names);
      assert.deepEqual(schema.propertyOrdering, names);
      names.forEach((name) => check(schema.properties[name]));
    }
    if (schema.type === "ARRAY") check(schema.items);
  };
  check(READ_SCHEMA);
  assert.deepEqual(READ_SCHEMA.properties.rows.items.properties.kind.enum, ROW_KINDS);
});
