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
