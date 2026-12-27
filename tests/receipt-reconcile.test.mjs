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

test("Costco: a discount under an item, naming it by code, comes off it", () => {
  const receipt = read(
    [
      row("ALANI W BREW", "22.59", { itemCode: "1937492" }),
      row("/ 1937492", "6.00-", { itemCode: "0000388735", kind: "discount" }),
      row("BANANAS", "1.49", { itemCode: "30669" })
    ],
    { subtotal: "18.08", taxes: ["0.00"], total: "18.08" }
  );
  assert.equal(receipt.check.status, "balanced");
  assert.deepEqual(receipt.items.map(({ name, price, discount }) => [name, price, discount]), [["ALANI W BREW", 22.59, 6], ["BANANAS", 1.49, 0]]);
});

test("Costco: it still does when the model files the discount as an item with no name", () => {
  const receipt = read(
    [row("ORANGE CHKN", "16.99", { itemCode: "1143205" }), row("ORANGE CHKN", "16.99", { itemCode: "1143205" }), row("/1143205", "4.00-", {}), row("/1143205", "4.00-", {})],
    { total: "25.98" }
  );
  // One discount each, not both on the same box.
  assert.deepEqual(paid(receipt), [["ORANGE CHKN", 12.99], ["ORANGE CHKN", 12.99]]);
});

test("Fry's: a saving already in the price is not taken off again", () => {
  const receipt = read(
    [
      row("OSCM BACON", "4.99"),
      row("YOUR SAVINGS", "4.00", { kind: "discount" }),
      row("DORITO CHIPS", "0.00"),
      row("Buy 2 Get 2 Free", "5.49", { kind: "discount" }),
      row("TAKIS FUEGO", "1.99"),
      row("eCpn Takis", "1.00", { kind: "discount" })
    ],
    { taxes: ["0.10"], total: "7.08" }
  );
  assert.equal(receipt.check.status, "balanced");
  assert.deepEqual(paid(receipt), [["OSCM BACON", 4.99], ["TAKIS FUEGO", 1.99]]);
});

test("the same words mean the opposite where the total says so", () => {
  const rows = [row("BACON", "8.99"), row("YOUR SAVINGS", "4.00", { kind: "discount" })];
  assert.deepEqual(paid(read(rows, { total: "4.99" })), [["BACON", 4.99]]);
  assert.deepEqual(paid(read(rows, { total: "8.99" })), [["BACON", 8.99]]);
});

test("a coupon filed as an item for sale is recognised by the sum", () => {
  const rows = [row("TAKIS FUEGO", "1.99"), row("eCpn Takis", "1.00")];
  assert.deepEqual(paid(read(rows, { total: "1.99" })), [["TAKIS FUEGO", 1.99]]);
  // But a product whose name only sounds like one stays a product.
  assert.deepEqual(paid(read([row("OFF DEEP WOODS", "6.49"), row("CANDLE", "2.00")], { total: "8.49" })), [["OFF DEEP WOODS", 6.49], ["CANDLE", 2]]);
});

test("money off the whole order is a line of its own, below zero, with a name", () => {
  const receipt = read(
    [row("EGGS", "2.49"), row("Regular Price", "$6.79", { kind: "note" }), row("AMYLU", "5.99"), row("10% off Storewide", "$0.85 -", { kind: "discount", appliesTo: "order" })],
    { subtotal: "8.48", taxes: ["$0.10", "$0.05"], total: "7.78" }
  );
  assert.equal(receipt.check.status, "balanced");
  assert.equal(receipt.tax, 0.15);
  assert.deepEqual(paid(receipt), [["EGGS", 2.49], ["AMYLU", 5.99], ["10% off Storewide", -0.85]]);

  const unnamed = read([row("EGGS", "2.49"), row("", "1.00-", { kind: "discount", appliesTo: "order" })], { total: "1.49" });
  assert.deepEqual(paid(unnamed), [["EGGS", 2.49], ["Discount", -1]]);
});

test("a dish comped at its full price comes to nothing, whichever way it was read", () => {
  for (const appliesTo of ["item", "order"]) {
    const receipt = read([row("PASTA", "17.49"), row("CAKE", "6.79"), row("Comp", "-6.79", { kind: "discount", appliesTo })], { total: "17.49" });
    assert.deepEqual(paid(receipt), [["PASTA", 17.49], ["CAKE", 0]]);
  }
});

test("a voided entry cancels one of the item, with or without an amount on it", () => {
  const rug = row("BATH RUG", "4.92", { itemCode: "019462530110" });
  const figures = { total: "9.88" };
  const voids = [
    row("BATH RUG", "", { itemCode: "019462530110", kind: "void" }),
    row("BATH RUG", "4.92-", { itemCode: "019462530110", kind: "void" }),
    row("BATH RUG", "4.92-", { itemCode: "019462530110", kind: "item" }),
    row("BATH RUG", "4.92-", { kind: "item" })
  ];
  for (const voided of voids) {
    const code = voided.itemCode;
    const receipt = read([{ ...rug, itemCode: code }, { ...rug, itemCode: code }, voided, row("LIP CARE", "4.96")], figures);
    assert.equal(receipt.check.status, "balanced", JSON.stringify(voided));
    assert.deepEqual(paid(receipt), [["BATH RUG", 4.92], ["LIP CARE", 4.96]]);
  }
});

test("the line under a void heading is a void, whatever the model files it as", () => {
  const rug = { itemCode: "019462530110" };
  const heading = row("** VOIDED ENTRY **", "", { kind: "void" });
  for (const kind of ["item", "discount", "note", "void"]) {
    const rows = [row("BATH RUG", "4.92", rug), row("BATH RUG", "4.92", rug), heading, row("BATH RUG", "4.92-", { ...rug, kind }), row("LIP CARE", "4.96")];
    assert.deepEqual(paid(read(rows, { total: "9.88" })), [["BATH RUG", 4.92], ["LIP CARE", 4.96]], kind);
  }
  // The heading speaks for the next line only.
  const later = read([row("SOAP", "4.00"), row("SOAP", "4.00"), heading, row("SOAP", "4.00-"), row("MILK", "3.00"), row("COUPON", "1.00-", { kind: "discount" })], { total: "6.00" });
  assert.deepEqual(paid(later), [["SOAP", 4], ["MILK", 2]]);
});

test("something returned that was never bought here stays a negative line", () => {
  assert.deepEqual(paid(read([row("SOCKS", "9.00"), row("SHIRT RETURN", "5.00-")], { total: "4.00" })), [["SOCKS", 9], ["SHIRT RETURN", -5]]);
});

test("a tip is charged whether the total is before it or after it", () => {
  const rows = [row("CHICKEN", "15.99")];
  for (const figures of [
    { total: "17.00", taxes: ["1.01"], tip: "3.00", amountPaid: "20.00" },
    { total: "17.00", taxes: ["1.01"], tip: "3.00" },
    { total: "20.00", taxes: ["1.01"], tip: "3.00" }
  ]) {
    const receipt = read(rows, figures);
    assert.equal(receipt.check.status, "balanced");
    assert.equal(receipt.total, 20);
    assert.deepEqual(paid(receipt), [["CHICKEN", 15.99], ["Tip", 3]]);
  }
});

test("tax listed twice is charged once, and tax inside the prices not at all", () => {
  assert.equal(read([row("SOAP", "10.00")], { taxes: ["0.80", "0.80"], total: "10.80" }).tax, 0.8);
  assert.equal(read([row("SOAP", "10.00")], { taxes: ["0.80"], total: "10.00" }).tax, 0);
});

test("a price the quantity contradicts is corrected when that settles the sum", () => {
  const rows = [row("SOUP", "6.97", { quantity: "3 @ $2.99" }), row("BREAD", "2.00")];
  assert.deepEqual(paid(read(rows, { total: "10.97" })), [["SOUP", 8.97], ["BREAD", 2]]);
  // A bundle price does not multiply out, and is left alone.
  assert.deepEqual(paid(read([row("LIMES 1 @ 4/5.00", "1.25")], { total: "1.25" })), [["LIMES", 1.25]]);
});

test("labels lose the code, the asterisks and the quantity detail", () => {
  const [item] = read([row("1725952 **KS ULTRA** 2 @ 10.99 ea", "21.98", { itemCode: "1725952" })], { total: "21.98" }).items;
  assert.equal(item.name, "KS ULTRA");
  assert.equal(item.itemCode, "1725952");
});

test("a receipt that does not add up says so, and by how much", () => {
  const receipt = read([row("MILK", "4.00"), row("EGGS", "3.00")], { taxes: ["0.50"], total: "6.50" });
  assert.deepEqual(receipt.check, { status: "mismatch", printedTotal: 6.5, itemsTotal: 7.5, difference: 1 });
});

test("the subtotal is what to check against when no total is printed", () => {
  const receipt = read([row("WRAP", "4.99")], { subtotal: "4.99", taxes: ["0.40"] });
  assert.equal(receipt.check.status, "balanced");
  assert.equal(receipt.total, 5.39);
  assert.equal(read([row("WRAP", "4.99")], {}).check.status, "unverified");
});

test("a receipt with no items becomes one line for what was bought", () => {
  const slip = read([], { subtotal: "14.90", taxes: ["0.83"], total: "15.73" });
  assert.equal(slip.check.status, "total-only");
  assert.deepEqual(paid(slip), [["Purchase", 14.9]]);
  assert.deepEqual(paid(read([], { subtotal: "20.00", total: "20.00", tip: "4.00" })), [["Purchase", 20], ["Tip", 4]]);
  assert.deepEqual(read([], {}).items, []);
});

test("a reply full of nonsense is survived", () => {
  for (const reading of [null, undefined, {}, { rows: "none" }, { rows: [null, 3, "x", {}], taxes: "1.00", total: {} }]) {
    assert.deepEqual(reconcileReceipt(reading).items, []);
  }
  const odd = read([row("MILK", "4.00", { kind: "surprise", itemCode: {} })], { total: "4.00" });
  assert.deepEqual(paid(odd), [["MILK", 4]]);
});

test("a long receipt with a dozen different promotions is settled quickly", () => {
  const rows = [];
  for (let index = 0; index < 60; index += 1) {
    rows.push(row(`ITEM ${index}`, "5.00"));
    rows.push(row(`Promo ${String.fromCharCode(97 + (index % 26))}`, "1.00", { kind: "discount" }));
  }
  const started = Date.now();
  assert.equal(read(rows, { total: "300.00" }).check.status, "balanced");
  assert.ok(Date.now() - started < 1000);
});
