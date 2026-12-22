import test from "node:test";
import assert from "node:assert/strict";
import { startTestServer, stubGemini, createFakePlaid } from "./helpers/test-server.mjs";
import { isPhotoPassValid } from "../server/receipt-photo.mjs";
import { READ_SCHEMA } from "../server/receipt-reader.mjs";

const server = await startTestServer({}, { plaid: createFakePlaid() });
test.after(() => server.close());

const JPEG_BASE64 = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64");
const VALID_KEY = "AIza" + "x".repeat(35);

// Answers each Gemini call with whatever the test queued, in order.
let replies = [];
const seen = [];
const restore = stubGemini((body, url) => {
  seen.push({ body, url });
  const next = replies.shift();
  if (typeof next === "function") return next(body, url);
  return next ?? "{}";
});
test.after(() => restore());

test("config reports the shared key to admins only, and a personal key once saved", async () => {
  const user = await server.signUp();
  const before = await user.get("/api/gemini-config");
  assert.equal(before.body.hasServerKey, false);
  assert.equal(before.body.hasUserKey, false);

  assert.equal((await user.put("/api/gemini-key", { apiKey: "nope" })).status, 400);
  assert.equal((await user.put("/api/gemini-key", { apiKey: VALID_KEY })).body.hasUserKey, true);
  assert.equal((await user.get("/api/gemini-config")).body.hasUserKey, true);
  const stored = await server.prisma.user.findUnique({ where: { id: user.user.id } });
  assert.ok(stored.geminiKeyCiphertext && !stored.geminiKeyCiphertext.includes(VALID_KEY));

  const cleared = await user.delete("/api/gemini-key");
  assert.deepEqual(cleared.body, { hasUserKey: false, hasServerKey: false });

  const admin = await server.admin();
  assert.equal((await admin.get("/api/gemini-config")).body.hasServerKey, true);
});

const photo = { imageBase64: JPEG_BASE64, mimeType: "image/jpeg" };
const printed = (text, amount, extra = {}) => ({ itemCode: null, text, quantity: null, crossedOut: null, amount, kind: "item", appliesTo: "item", lowConfidence: false, ...extra });
const costco = (rows, total) =>
  JSON.stringify({ isReceipt: true, documentType: "store receipt", storeName: "Costco", rows, subtotal: null, taxes: ["1.00"], total, tip: null, amountPaid: null });

test("parse: no key, bad input, then a receipt that adds up", async () => {
  const user = await server.signUp();
  const noKey = await user.post("/api/gemini/parse", { imageBase64: JPEG_BASE64, mimeType: "image/jpeg" });
  assert.equal(noKey.status, 503);

  const admin = await server.admin();
  assert.equal((await admin.post("/api/gemini/parse", {})).status, 400);
  assert.equal((await admin.post("/api/gemini/parse", { imageBase64: "x", mimeType: "image/gif" })).status, 400);
  assert.equal((await admin.post("/api/gemini/parse", { imageBase64: "x", mimeType: "image/jpeg", model: "../evil" })).status, 400);

  replies.push(
    costco([printed("MILK", "4.00", { itemCode: "12345" }), printed("/ 12345", "1.00-", { itemCode: "0000388735" }), printed("EGGS", "5.00", { itemCode: "x1" })], "9.00")
  );
  const parsed = await admin.post("/api/v1/gemini/parse", { imageBase64: JPEG_BASE64, mimeType: "image/jpeg" });
  assert.equal(parsed.status, 200, JSON.stringify(parsed.body));
  assert.equal(parsed.body.storeName, "Costco");
  assert.deepEqual(parsed.body.items, [
    { name: "MILK", itemCode: "12345", price: 4, discount: 1, lowConfidence: false },
    { name: "EGGS", itemCode: null, price: 5, discount: 0, lowConfidence: false }
  ]);
  assert.deepEqual(parsed.body.check, { status: "balanced", printedTotal: 9, itemsTotal: 9, difference: 0, reads: 1 });
  assert.ok(isPhotoPassValid(parsed.body.photoPass, admin.user.id));

  const { url, body } = seen.at(-1);
  // The key travels in a header, never in the URL.
  assert.ok(!url.includes("key="));
  assert.equal(body.generationConfig.responseMimeType, "application/json");
  assert.deepEqual(body.generationConfig.responseSchema, READ_SCHEMA);
  assert.equal(body.generationConfig.temperature, 0);
  assert.equal(body.contents[0].parts[1].inlineData.data, JPEG_BASE64);
});

test("parse: one that does not add up is read again, and the misreading is not what comes back", async () => {
  const admin = await server.admin();
  const before = seen.length;
  replies.push(costco([printed("MILK", "4.00"), printed("EGGS", "8.00")], "10.00"), costco([printed("MILK", "4.00"), printed("EGGS", "5.00")], "10.00"));
  const parsed = await admin.post("/api/gemini/parse", photo);
  assert.equal(parsed.body.check.status, "balanced");
  assert.equal(parsed.body.check.reads, 2);
  assert.equal(parsed.body.items[1].price, 5);
  assert.match(seen[before + 1].body.contents[0].parts[0].text, /does not add up/);
});

test("parse: a photo that is not a receipt, and a receipt nothing can be read from", async () => {
  const admin = await server.admin();
  replies.push(JSON.stringify({ isReceipt: false, documentType: "a cat", storeName: null, rows: [], taxes: [] }));
  const cat = await admin.post("/api/gemini/parse", photo);
  assert.equal(cat.status, 422);
  assert.equal(cat.body.code, "not_a_receipt");
  assert.equal(cat.body.photoPass, undefined);

  const blank = JSON.stringify({ isReceipt: true, documentType: "store receipt", rows: [], taxes: [] });
  replies.push(blank, blank, blank);
  const faded = await admin.post("/api/gemini/parse", photo);
  assert.equal(faded.status, 422);
  assert.equal(faded.body.code, "unreadable_receipt");
});

test("parse: a busy model gives way to the other one, and a dead end is reported", async () => {
  const admin = await server.admin();
  const model = (call) => /models\/([^:]+):/.exec(call.url)[1];
  const failure = (status, message) => new Response(JSON.stringify({ error: { message } }), { status });

  let before = seen.length;
  replies.push(failure(503, "busy"), costco([printed("MILK", "4.00")], "5.00"));
  assert.equal((await admin.post("/api/gemini/parse", photo)).body.check.status, "balanced");
  assert.deepEqual(seen.slice(before).map(model), ["gemini-3.5-flash-lite", "gemini-3.5-flash"]);

  // A key that cannot use the other model goes on with its own.
  before = seen.length;
  replies.push(failure(503, "busy"), failure(404, "no such model"), costco([printed("MILK", "4.00")], "5.00"));
  assert.equal((await admin.post("/api/gemini/parse", photo)).status, 200);
  assert.deepEqual(seen.slice(before).map(model), ["gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3.5-flash-lite"]);

  replies.push(failure(429, "quota"), failure(429, "quota"), failure(429, "quota"));
  const quota = await admin.post("/api/gemini/parse", photo);
  assert.equal(quota.status, 502);
  assert.match(quota.body.error, /429 - quota/);

  before = seen.length;
  replies.push(failure(400, "bad image"));
  assert.equal((await admin.post("/api/gemini/parse", photo)).status, 400);
  assert.equal(seen.length, before + 1, "a refusal is not worth repeating");

  replies.push("this is not json", "nor this", "nor this");
  assert.equal((await admin.post("/api/gemini/parse", photo)).status, 502);

  const stuck = () => {
    throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
  };
  replies.push(stuck, stuck, stuck);
  assert.equal((await admin.post("/api/gemini/parse", photo)).status, 504);
});

test("a saved key that can no longer be decrypted asks to be re-entered", async () => {
  const user = await server.signUp();
  await server.prisma.user.update({
    where: { id: user.user.id },
    data: { geminiKeyCiphertext: "AAAA", geminiKeyIv: "AAAAAAAAAAAAAAAA", geminiKeyAuthTag: "AAAAAAAAAAAAAAAAAAAAAA==" }
  });
  const response = await user.post("/api/gemini/parse", { imageBase64: JPEG_BASE64, mimeType: "image/jpeg" });
  assert.equal(response.status, 400);
  assert.match(response.body.error, /re-enter/);
});

test("identify: grounded first, ungrounded when search is unavailable", async () => {
  const admin = await server.admin();
  assert.equal((await admin.post("/api/items/identify", { items: [] })).status, 400);

  replies.push(
    JSON.stringify({
      items: [
        { id: "l1", name: "Great Value Milk", confidence: 0.97, reasoning: "SKU lookup", alternatives: [] },
        { id: "ghost", name: "Not asked about", confidence: 1 }
      ]
    })
  );
  const grounded = await admin.post("/api/items/identify", {
    storeName: "Walmart",
    items: [{ id: "l1", label: "GV MLK", itemCode: "007874", amount: 3.5, hint: "Great Value Milk" }]
  });
  assert.equal(grounded.status, 200);
  assert.equal(grounded.body.grounded, true);
  assert.deepEqual(grounded.body.items.map((item) => item.id), ["l1"]);
  assert.equal(grounded.body.items[0].confidence, 0.97);
  assert.ok(seen.at(-1).body.tools, "the first call is grounded");

  replies.push(new Response("{}", { status: 429 }), JSON.stringify({ items: [{ id: "l1", name: "Milk", confidence: 0.99 }] }));
  const fallback = await admin.post("/api/items/identify", { items: [{ id: "l1", label: "MLK" }] });
  assert.equal(fallback.body.grounded, false);
  assert.equal(fallback.body.items[0].confidence, 0.85, "an ungrounded answer is capped");

  replies.push(new Response("{}", { status: 500 }));
  assert.equal((await admin.post("/api/items/identify", { items: [{ id: "l1", label: "MLK" }] })).status, 502);

  replies.push("no json here");
  assert.equal((await admin.post("/api/items/identify", { items: [{ id: "l1", label: "MLK" }] })).status, 502);
});

test("item aliases: confirm, count up, list, forget", async () => {
  const user = await server.signUp();
  assert.equal((await user.put("/api/item-aliases", { lookupKey: "" })).status, 400);
  const first = await user.put("/api/item-aliases", { lookupKey: "gv mlk", storeKey: "Walmart", resolvedName: "Milk", brand: "GV", size: "1 gal" });
  assert.equal(first.body.timesConfirmed, 1);
  assert.equal(first.body.storeKey, "walmart");
  const second = await user.put("/api/item-aliases", { lookupKey: "gv mlk", storeKey: "walmart", resolvedName: "Milk" });
  assert.equal(second.body.timesConfirmed, 2);
  const renamed = await user.put("/api/item-aliases", { lookupKey: "gv mlk", storeKey: "walmart", resolvedName: "Whole Milk" });
  assert.equal(renamed.body.timesConfirmed, 1);

  assert.equal((await user.get("/api/item-aliases")).body.aliases.length, 1);
  assert.equal((await user.delete("/api/item-aliases")).status, 400);
  assert.equal((await user.delete("/api/item-aliases?lookupKey=gv%20mlk&storeKey=Walmart")).body.deleted, 1);
  assert.equal((await user.get("/api/item-aliases")).body.aliases.length, 0);
});

test("categorize: files the month's receipts and transactions and stores the result", async () => {
  const admin = await server.admin();
  const receipt = (
    await admin.post("/api/receipts", {
      storeName: "Target",
      category: "Groceries",
      total: 30,
      lines: [{ clientId: "a", label: "Towels", amount: 30, ignored: false }],
      people: [],
      assignments: []
    })
  ).body;
  const connection = await server.prisma.bankConnection.create({
    data: { userId: admin.user.id, encryptedToken: "x", tokenIv: "x", tokenAuthTag: "x", accounts: { create: { plaidAccountId: "cat-acc" } } },
    include: { accounts: true }
  });
  const spend = await server.prisma.bankTransaction.create({
    data: { accountId: connection.accounts[0].id, plaidTxnId: "cat-1", date: new Date("2026-09-03"), description: "Delta", amount: -300 }
  });
  const income = await server.prisma.bankTransaction.create({
    data: { accountId: connection.accounts[0].id, plaidTxnId: "cat-2", date: new Date("2026-09-04"), description: "Payroll", amount: 900 }
  });

  assert.equal((await admin.post("/api/budget/categorize", { month: "2026-9", receiptIds: [receipt.id] })).status, 400);

  replies.push((body) => {
    const prompt = body.contents[0].parts[0].text;
    assert.match(prompt, /Target/);
    assert.match(prompt, /Delta/);
    assert.doesNotMatch(prompt, /Payroll/, "money coming in is not spending");
    return JSON.stringify({ items: [{ id: "r1", category: "shopping" }, { id: "t1", category: "Travel" }] });
  });
  const sorted = await admin.post("/api/budget/categorize", {
    month: "2026-09",
    receiptIds: [receipt.id],
    transactionIds: [spend.id, income.id]
  });
  assert.equal(sorted.status, 200, JSON.stringify(sorted.body));
  assert.equal(sorted.body.updated, 2);
  assert.equal(sorted.body.receipts[receipt.id], "Shopping");
  assert.equal(sorted.body.transactions[spend.id], "Travel");
  assert.equal((await server.prisma.receipt.findUnique({ where: { id: receipt.id } })).budgetCategory, "Shopping");
  assert.equal((await admin.get("/api/transactions")).body.find((t) => t.id === spend.id).budgetCategory, "Travel");

  replies.push(new Response("{}", { status: 400 }));
  assert.equal((await admin.post("/api/budget/categorize", { month: "2026-09", receiptIds: [receipt.id] })).status, 400);
  replies.push("garbage");
  assert.equal((await admin.post("/api/budget/categorize", { month: "2026-09", receiptIds: [receipt.id] })).status, 502);
});

test("categorize: a regular account's transaction ids are ignored, and an empty month is a no-op", async () => {
  const user = await server.signUp();
  await user.put("/api/gemini-key", { apiKey: VALID_KEY });
  const nothing = await user.post("/api/budget/categorize", { month: "2026-09", receiptIds: ["not-mine"], transactionIds: ["also-not"] });
  assert.equal(nothing.status, 200);
  assert.equal(nothing.body.updated, 0);
});
