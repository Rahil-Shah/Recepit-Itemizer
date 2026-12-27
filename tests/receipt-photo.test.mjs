// A photo that does not show a receipt is not saved, by any way in.
import test from "node:test";
import assert from "node:assert/strict";
import { startTestServer, stubGemini, JPEG_DATA_URL } from "./helpers/test-server.mjs";
import { isPhotoPassValid, issuePhotoPass } from "../server/receipt-photo.mjs";

const server = await startTestServer();
let answer = { documentType: "receipt", isReceipt: true };
let asked = 0;
const restore = stubGemini(() => {
  asked += 1;
  return typeof answer === "function" ? answer() : JSON.stringify(answer);
});
test.after(async () => {
  restore();
  await server.close();
});

const RECEIPT = { documentType: "store receipt", isReceipt: true };
const CAT = { documentType: "a cat", isReceipt: false };
const payload = (extra) => ({
  storeName: "Store",
  category: "Groceries",
  total: 4,
  lines: [{ clientId: "a", label: "Milk", amount: 4, ignored: false }],
  people: [],
  assignments: [],
  imageDataUrl: JPEG_DATA_URL,
  ...extra
});

/** Sends it and says how many times Gemini was asked. */
async function send(client, method, url, body) {
  asked = 0;
  const response = await client[method](url, body);
  return { ...response, asked };
}

test("a pass is good for one account, for a day, and cannot be made up", () => {
  const pass = issuePhotoPass("user-1", 1_000);
  assert.equal(isPhotoPassValid(pass, "user-1", 2_000), true);
  assert.equal(isPhotoPassValid(pass, "user-2", 2_000), false);
  assert.equal(isPhotoPassValid(pass, "user-1", 1_000 + 25 * 60 * 60 * 1000), false);
  const [expires, signature] = pass.split(".");
  assert.equal(isPhotoPassValid(`${Number(expires) + 1}.${signature}`, "user-1", 2_000), false);
  for (const junk of [undefined, null, "", "x", 5, {}, `${expires}.`, `${expires}.${"a".repeat(43)}`]) {
    assert.equal(isPhotoPassValid(junk, "user-1", 2_000), false);
  }
});

test("saving a receipt: a photo of something else is refused, and nothing is stored", async () => {
  const admin = await server.admin();
  answer = CAT;
  const refused = await send(admin, "post", "/api/receipts", payload());
  assert.equal(refused.status, 422);
  assert.equal(refused.body.code, "not_a_receipt");
  assert.match(refused.body.error, /doesn't look like a receipt/);
  assert.equal(refused.asked, 1);
  assert.equal(await server.prisma.receipt.count({ where: { userId: admin.user.id } }), 0);

  // The same lines with no photo are fine, and cost no call.
  const typed = await send(admin, "post", "/api/receipts", payload({ imageDataUrl: null }));
  assert.equal(typed.status, 201);
  assert.equal(typed.asked, 0);

  answer = RECEIPT;
  const saved = await send(admin, "post", "/api/receipts", payload());
  assert.equal(saved.status, 201);
  assert.equal(saved.asked, 1);
});

test("editing one: the photo it has is kept when the new one is refused", async () => {
  const admin = await server.admin();
  answer = RECEIPT;
  const { body: receipt } = await send(admin, "post", "/api/receipts", payload());
  const before = await server.prisma.receipt.findUnique({ where: { id: receipt.id } });

  answer = CAT;
  const refused = await send(admin, "put", `/api/receipts/${receipt.id}`, payload({ storeName: "Changed", imageDataUrl: "data:image/png;base64,AAAA" }));
  assert.equal(refused.status, 422);
  const after = await server.prisma.receipt.findUnique({ where: { id: receipt.id } });
  assert.equal(after.imageData, before.imageData);
  assert.equal(after.storeName, "Store");

  const edited = await send(admin, "put", `/api/receipts/${receipt.id}`, payload({ storeName: "Changed", imageDataUrl: null }));
  assert.equal(edited.status, 200);
  assert.equal(edited.asked, 0);
});

test("a photo that was just read is not looked at twice, but only for whoever read it", async () => {
  const admin = await server.admin();
  answer = CAT;
  const own = await send(admin, "post", "/api/receipts", payload({ photoPass: issuePhotoPass(admin.user.id) }));
  assert.equal(own.status, 201);
  assert.equal(own.asked, 0);

  const borrowed = await send(admin, "post", "/api/receipts", payload({ photoPass: issuePhotoPass("someone-else") }));
  assert.equal(borrowed.status, 422);
});

test("one busy model is not a way past the check", async () => {
  const admin = await server.admin();
  answer = () => (asked === 1 ? new Response("{}", { status: 503 }) : JSON.stringify(CAT));
  const refused = await send(admin, "post", "/api/receipts", payload());
  assert.equal(refused.status, 422);
  assert.equal(refused.asked, 2);
});

test("when the check cannot run, the receipt is kept", async () => {
  const admin = await server.admin();
  const outages = [
    () => new Response("{}", { status: 503 }),
    () => {
      throw new TypeError("fetch failed");
    },
    () => "no json",
    () => "{}"
  ];
  for (const outage of outages) {
    answer = outage;
    const kept = await send(admin, "post", "/api/receipts", payload());
    assert.equal(kept.status, 201);
    assert.equal(kept.asked, 2, "both models were tried first");
  }

  // An account with no key has nothing to ask with.
  answer = CAT;
  const keyless = await send(await server.signUp(), "post", "/api/receipts", payload());
  assert.equal(keyless.status, 201);
  assert.equal(keyless.asked, 0);
});
