// The example receipts (tests/receipts), all the way through: the photo is
// picked in the page, shrunk by a real browser, read by the real server, shown
// as lines, saved, and compared with what the paper says.
//
//   npm run test:e2e                      the model's answers are replayed
//   E2E_GEMINI=live npm run test:e2e      Gemini reads the photos, with GEMINI_API_KEY
//
// Replayed, it proves the app is right about a correct reading. Live, it proves
// that the prompt and the model still give one. The account and the database
// are made for the run and gone after it.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium } from "playwright-core";
import { startTestServer, stubGemini, useRealGemini } from "../helpers/test-server.mjs";
import { compareLines, receiptFixtures } from "../helpers/receipt-fixtures.mjs";

const LIVE = process.env.E2E_GEMINI === "live";
if (LIVE && !process.env.GEMINI_API_KEY) {
  throw new Error("E2E_GEMINI=live needs GEMINI_API_KEY. In GitHub: Settings, Secrets and variables, Actions.");
}
// A model is not a function: one odd reading in three is not a regression, two
// are. Replayed answers never vary, so once is enough.
const PASSES_NEEDED = LIVE ? 2 : 1;
const FAILURES_ALLOWED = LIVE ? 1 : 0;
// Gemini being busy says nothing about this code. Wait for it, within reason.
const OUTAGE_WAITS_MS = LIVE ? [15_000, 30_000, 60_000] : [];

const server = await startTestServer();
let replies = [];
let restore = () => {};
if (LIVE) useRealGemini();
else restore = stubGemini(() => JSON.stringify(replies.shift() ?? {}));

const CHROMIUM = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
const browser = await chromium.launch(existsSync(CHROMIUM) ? { executablePath: CHROMIUM } : { channel: "chrome" });
test.after(async () => {
  await browser.close();
  restore();
  await server.close();
});

class Outage extends Error {}

// How often the server said it got no answer about a photo it was saving.
let uncheckedPhotos = 0;
const logError = console.error;
console.error = (...args) => {
  if (/^Could not check a receipt photo with/.test(String(args[0]))) uncheckedPhotos += 1;
  logError(...args);
};

/** The Split tab, signed in to a new account that may use the server's key. */
async function openApp() {
  const admin = await server.admin();
  const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  await context.addCookies([{ name: "rr_session", value: admin.sessionToken, url: server.baseUrl }]);
  const page = await context.newPage();
  // Web fonts are not what is being tested.
  await page.route((url) => url.origin !== server.baseUrl, (route) => route.abort());
  await page.goto(server.baseUrl);
  await page.locator("#receiptImage").waitFor({ state: "attached" });
  await page.locator("#saveReceiptButton").waitFor();
  return { page, admin, close: () => context.close() };
}

/** Picks the photo and waits for the page to say how reading it went. */
async function readPhoto(page, fixture) {
  replies = LIVE ? [] : fixture.replies();
  const answered = page.waitForResponse((response) => response.url().endsWith("/api/gemini/parse"), { timeout: 150_000 });
  await page.setInputFiles("#receiptImage", { name: "receipt.jpg", mimeType: "image/jpeg", buffer: fixture.photo });
  const response = await answered;
  if (LIVE && [429, 502, 504].includes(response.status())) throw new Outage(`Gemini could not be reached: ${await response.text()}`);
  await page.locator("#parseButton:not([disabled])").waitFor();
  return response;
}

async function save(page) {
  await page.click("#saveReceiptButton");
  await page.waitForFunction(() => !/^(Saving\.\.\.)?$/.test(document.querySelector("#saveStatus").textContent));
  return page.locator("#saveStatus").textContent();
}

const latestReceipt = (admin) => server.prisma.receipt.findFirst({ where: { userId: admin.user.id }, orderBy: { createdAt: "desc" }, include: { lines: true } });

async function checkReceipt(fixture) {
  const { expected } = fixture;
  const { page, admin, close } = await openApp();
  try {
    await readPhoto(page, fixture);

    const total = `$${expected.total.toFixed(2)}`;
    assert.equal(await page.locator("#receiptTotal").textContent(), total, "the total on the page");
    assert.equal(await page.locator("#receiptTotalCheck").textContent(), "Matches the receipt");
    assert.equal(Number(await page.inputValue("#taxInput")), expected.tax);
    const names = await page.locator("#receiptLinesList").textContent();
    assert.doesNotMatch(names, /unnamed|unknown item/i, "every line has a name");

    assert.match(await save(page), /Saved to history with the receipt photo/);
    const saved = await latestReceipt(admin);
    assert.deepEqual(compareLines(saved.lines.map((line) => [line.label, Number(line.amount)]), expected.lines), []);
    assert.equal(Number(saved.total), expected.total);
    assert.equal(Number(saved.tax), expected.tax);
    assert.ok(saved.imageData.length > 1000, "the photo is kept");
  } finally {
    await close();
  }
}

async function checkRefusal(fixture) {
  const { page, admin, close } = await openApp();
  try {
    const response = await readPhoto(page, fixture);
    assert.equal(response.status(), 422);
    assert.match(await page.locator("#ocrStatusText").textContent(), /doesn't look like a receipt/);
    assert.ok(await page.locator("#receiptPreviewWrap").isHidden(), "the photo is gone from the page");
    assert.equal(await page.locator("#receiptLinesList .table-row").count(), 0);

    // Lines typed by hand can still be saved, but not with that photo.
    await page.fill("#receiptText", "Milk 4.00");
    await page.click("#parseButton");
    assert.equal(await save(page), "Saved to history.");
    assert.equal((await latestReceipt(admin)).imageData, null);

    // Nor does going around the page help.
    replies = [{ documentType: "something else", isReceipt: false }];
    uncheckedPhotos = 0;
    const direct = await admin.post("/api/receipts", {
      category: "Other",
      lines: [{ clientId: "a", label: "Milk", amount: 4 }],
      imageDataUrl: `data:image/jpeg;base64,${fixture.photo.toString("base64")}`
    });
    // With no answer from either model the server lets a photo through, by design.
    if (LIVE && direct.status === 201 && uncheckedPhotos === 2) throw new Outage("Gemini could not be asked about the photo");
    assert.equal(direct.status, 422);
  } finally {
    await close();
  }
}

for (const fixture of receiptFixtures()) {
  test(`${fixture.name}: ${fixture.expected.shows}`, async (t) => {
    const check = fixture.expected.isReceipt === false ? checkRefusal : checkReceipt;
    const waits = [...OUTAGE_WAITS_MS];
    let passes = 0;
    let failures = 0;
    while (passes < PASSES_NEEDED) {
      try {
        await check(fixture);
        passes += 1;
      } catch (error) {
        if (error instanceof Outage && waits.length > 0) {
          t.diagnostic(error.message);
          await new Promise((resolve) => setTimeout(resolve, waits.shift()));
          continue;
        }
        failures += 1;
        if (error instanceof Outage || failures > FAILURES_ALLOWED) throw error;
        t.diagnostic(`one reading was wrong, trying again: ${error.message}`);
      }
    }
  });
}
