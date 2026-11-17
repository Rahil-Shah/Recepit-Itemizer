// Edits that must not overwrite each other, input that must answer 400 rather
// than 500, and month windows drawn in the caller's time zone.
import test from "node:test";
import assert from "node:assert/strict";
import { startTestServer, TestClient } from "./helpers/test-server.mjs";
import { getZonedMonthRange, getZonedYearRange, isTimeZone, zonedDate } from "../server/month.mjs";

const server = await startTestServer();
test.after(() => server.close());

function receiptBody(overrides = {}) {
  return {
    storeName: "Corner Shop",
    category: "Groceries",
    subtotal: 10,
    tax: 1,
    total: 11,
    people: [],
    lines: [
      { clientId: "a", label: "Milk", amount: 4, isFood: true },
      { clientId: "b", label: "Soap", amount: 6 }
    ],
    assignments: [],
    imageDataUrl: null,
    ...overrides
  };
}

test("receipts: an edit based on a stale copy is refused, not written over the newer one", async () => {
  const user = await server.signUp();
  const saved = (await user.post("/api/receipts", receiptBody())).body;
  assert.ok(saved.updatedAt);

  const first = await user.put(`/api/receipts/${saved.id}`, receiptBody({ storeName: "First", expectedUpdatedAt: saved.updatedAt }));
  assert.equal(first.status, 200);
  assert.notEqual(first.body.updatedAt, saved.updatedAt);

  // A second tab still holding the original copy.
  const stale = await user.put(`/api/receipts/${saved.id}`, receiptBody({ storeName: "Stale", expectedUpdatedAt: saved.updatedAt }));
  assert.equal(stale.status, 409);
  assert.match(stale.body.error, /changed/);
  const [listed] = (await user.get("/api/receipts")).body;
  assert.equal(listed.storeName, "First");
  assert.equal(listed.lines.length, 2);

  // The current version is accepted, and a caller that sends none still works.
  const next = await user.put(`/api/receipts/${saved.id}`, receiptBody({ storeName: "Second", expectedUpdatedAt: first.body.updatedAt }));
  assert.equal(next.status, 200);
  assert.equal((await user.put(`/api/receipts/${saved.id}`, receiptBody({ storeName: "Third" }))).status, 200);
  assert.equal((await user.put(`/api/receipts/${saved.id}`, receiptBody({ expectedUpdatedAt: "soon" }))).status, 400);
});

test("receipts: lines and people come back in the order they were sent", async () => {
  const user = await server.signUp();
  const [me] = (await user.get("/api/people")).body;
  const names = ["Zed", "Amy", "Moe"];
  const others = [];
  for (const name of names) others.push((await user.post("/api/people", { name })).body);
  const lines = Array.from({ length: 40 }, (_, index) => ({ clientId: `l${index}`, label: `Item ${index}`, amount: index + 1 }));
  const saved = await user.post(
    "/api/receipts",
    receiptBody({
      lines,
      people: [{ clientId: me.id }, ...others.map((person) => ({ clientId: person.id }))],
      assignments: lines.map((line, index) => ({
        lineClientId: line.clientId,
        personClientId: others[index % 3].id,
        mode: "percentage",
        value: 33.3333
      }))
    })
  );
  assert.equal(saved.status, 201);
  assert.deepEqual(saved.body.lines.map((line) => line.label), lines.map((line) => line.label));
  saved.body.lines.forEach((line, index) => {
    assert.equal(line.assignments[0].personName, names[index % 3]);
    // Four decimals of a percentage survive the round trip.
    assert.equal(line.assignments[0].value, 33.3333);
  });

  const bad = await user.post("/api/receipts", receiptBody({ people: [{ clientId: "not-mine" }] }));
  assert.equal(bad.status, 400);
  const twice = await user.post("/api/receipts", receiptBody({ people: [{ clientId: me.id }, { clientId: me.id }] }));
  assert.equal(twice.status, 400);
});

test("share links: two edits from the same copy cannot both win", async () => {
  const user = await server.signUp();
  const saved = (await user.post("/api/receipts", receiptBody())).body;
  const share = (await user.post(`/api/receipts/${saved.id}/shares`, { expiresInMinutes: 60, canEdit: true })).body;
  const api = share.path.replace("/r/", "/api/shared-receipts/");
  const visitor = new TestClient(server.baseUrl);

  const opened = (await visitor.get(api)).body;
  const edit = (storeName) => ({
    updatedAt: opened.updatedAt,
    storeName,
    tax: 1,
    lines: opened.lines.map((line) => ({ id: line.id, label: line.name, amount: line.amount, assignments: [] }))
  });
  const results = await Promise.all([visitor.put(api, edit("One")), visitor.put(api, edit("Two"))]);
  assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
  assert.equal((await visitor.put(api, { ...edit("Three"), updatedAt: "not a date" })).status, 409);
});

test("people: adding a name that exists returns it, even at the limit", async () => {
  const user = await server.signUp();
  await user.get("/api/people"); // creates the owner's own entry, which counts
  const first = await user.post("/api/people", { name: "Sam" });
  assert.equal(first.status, 201);
  const again = await user.post("/api/people", { name: " Sam " });
  assert.equal(again.status, 200);
  assert.equal(again.body.id, first.body.id);

  for (let i = 2; i < 10; i += 1) assert.equal((await user.post("/api/people", { name: `P${i}` })).status, 201);
  assert.equal((await user.post("/api/people", { name: "One too many" })).status, 400);
  assert.equal((await user.post("/api/people", { name: "Sam" })).status, 200);
  assert.equal((await user.post("/api/people", { name: 7 })).status, 400);
});

test("rent: malformed months, years and dates answer 400", async () => {
  const user = await server.signUp();
  const cases = [
    { year: 2026, month: 1.5, amount: 1 },
    { year: 2026.5, month: 1, amount: 1 },
    { year: 2026, month: 1, amount: 1, date: "not a date" }
  ];
  for (const body of cases) {
    assert.equal((await user.post("/api/rent-entries", body)).status, 400, JSON.stringify(body));
  }
  const entry = (await user.post("/api/rent-entries", { year: 2026, month: 3, amount: 900, date: "2026-03-01" })).body;
  for (const date of ["2026-02-31T99:99", "1800-01-01", "2026-13-01"]) {
    assert.equal((await user.patch(`/api/rent-entries/${entry.id}`, { date })).status, 400, date);
  }
  assert.equal((await user.patch(`/api/rent-entries/${entry.id}`, { date: "2026-04-02" })).body.month, 4);
});

test("rent: an entry outlives the bank transaction behind it, without the dead reference", async () => {
  const admin = await server.admin();
  const me = (await admin.get("/api/auth/me")).body;
  const connection = await server.prisma.bankConnection.create({
    data: { userId: me.id, encryptedToken: "x", tokenIv: "x", tokenAuthTag: "x" }
  });
  const account = await server.prisma.bankAccount.create({ data: { connectionId: connection.id, plaidAccountId: "acct-rent-fk" } });
  const txn = await server.prisma.bankTransaction.create({
    data: { accountId: account.id, plaidTxnId: "txn-rent-fk", date: new Date("2026-05-01"), amount: -900 }
  });
  const entry = await admin.post("/api/rent-entries", { year: 2026, month: 5, amount: 900, bankTransactionId: txn.id });
  assert.equal(entry.status, 201);
  assert.equal(entry.body.bankTransactionId, txn.id);

  // Unlinking the bank removes its transactions.
  await server.prisma.bankConnection.delete({ where: { id: connection.id } });
  const [after] = (await admin.get("/api/rent-entries?month=2026-05")).body;
  assert.equal(after.id, entry.body.id);
  assert.equal(after.bankTransactionId, null);
});

test("food summary: the month is the caller's month when a time zone is sent", async () => {
  const user = await server.signUp();
  await user.post("/api/receipts", receiptBody());
  const now = new Date();

  // Somewhere it is already tomorrow and somewhere it is still yesterday; in
  // each, the receipt is in the month that zone's calendar shows right now.
  for (const zone of ["Pacific/Kiritimati", "Pacific/Pago_Pago", "UTC"]) {
    const today = zonedDate(now, zone);
    const month = today.slice(0, 7);
    const inMonth = await user.get(`/api/receipts/food-summary?month=${month}&tz=${encodeURIComponent(zone)}`);
    assert.equal(inMonth.status, 200);
    assert.equal(inMonth.body.foodReceipts.length, 1, zone);
    assert.equal(inMonth.body.foodReceipts[0].date, today, zone);

    const [year, monthNumber] = month.split("-").map(Number);
    const earlier = monthNumber === 1 ? `${year - 1}-12` : `${year}-${String(monthNumber - 1).padStart(2, "0")}`;
    const before = await user.get(`/api/receipts/food-summary?month=${earlier}&tz=${encodeURIComponent(zone)}`);
    assert.equal(before.body.foodReceipts.length, 0, zone);
  }

  assert.equal((await user.get("/api/receipts/food-summary?month=2026-01&tz=Mars/Olympus")).status, 400);
  assert.equal((await user.get("/api/education-expenses/export?month=2026-01&tz=Mars/Olympus")).status, 400);
  const exported = await user.get(`/api/education-expenses/export?year=${now.getUTCFullYear()}&format=pdf&tz=America/Chicago`, { raw: true });
  assert.equal(exported.status, 200);
});

test("zoned ranges start at local midnight, across daylight-saving changes", () => {
  assert.equal(isTimeZone("America/Chicago"), true);
  assert.equal(isTimeZone("Nowhere/Land"), false);
  assert.equal(isTimeZone(""), false);

  // Chicago is UTC-6 in winter and UTC-5 in summer; March and November each
  // contain a change, so their two ends are on different offsets.
  const march = getZonedMonthRange(2026, 3, "America/Chicago");
  assert.equal(march.start.toISOString(), "2026-03-01T06:00:00.000Z");
  assert.equal(march.end.toISOString(), "2026-04-01T05:00:00.000Z");
  const november = getZonedMonthRange(2026, 11, "America/Chicago");
  assert.equal(november.start.toISOString(), "2026-11-01T05:00:00.000Z");
  assert.equal(november.end.toISOString(), "2026-12-01T06:00:00.000Z");
  const december = getZonedMonthRange(2026, 12, "Asia/Kolkata");
  assert.equal(december.start.toISOString(), "2026-11-30T18:30:00.000Z");
  assert.equal(december.end.toISOString(), "2026-12-31T18:30:00.000Z");
  const year = getZonedYearRange(2026, "Asia/Tokyo");
  assert.equal(year.start.toISOString(), "2025-12-31T15:00:00.000Z");
  assert.equal(year.end.toISOString(), "2026-12-31T15:00:00.000Z");

  // 8pm on the 31st in Los Angeles is already the 1st in UTC.
  const evening = new Date("2026-11-01T03:00:00.000Z");
  assert.equal(zonedDate(evening, "America/Los_Angeles"), "2026-10-31");
  assert.equal(zonedDate(evening, "UTC"), "2026-11-01");
});
