// The app on a phone, in a real browser: jsdom lays nothing out, so it cannot
// tell that a button is hidden or that a page is wider than the screen.
import test from "node:test";
import assert from "node:assert/strict";
import { devices } from "playwright-core";
import { startTestServer } from "../helpers/test-server.mjs";
import { launchBrowser, stayOn } from "../helpers/browser.mjs";

const server = await startTestServer();
const browser = await launchBrowser();
const admin = await server.admin();
const user = await server.signUp();
test.after(async () => {
  await browser.close();
  await server.close();
});

// iPhone SE is the narrowest screen worth supporting, at 320px.
const PHONES = ["iPhone SE", "iPhone 13", "Pixel 7"];
const TABS = ["/split", "/history", "/budgets", "/settings"];

async function openPhone(name, account) {
  const { defaultBrowserType, ...device } = devices[name];
  const context = await browser.newContext(device);
  if (account) await context.addCookies([{ name: "rr_session", value: account.sessionToken, url: server.baseUrl }]);
  const page = await context.newPage();
  await stayOn(server, page);
  return page;
}

/** The buttons in a header that a thumb cannot reach: off the screen, or too small. */
const outOfReach = (page, header) =>
  page.locator(`${header} button:visible`).evaluateAll((buttons) =>
    buttons
      .map((button) => ({ name: button.getAttribute("aria-label") ?? button.textContent.trim(), box: button.getBoundingClientRect() }))
      .filter(({ box }) => box.left < 0 || box.right > document.documentElement.clientWidth || box.width < 36 || box.height < 36)
      .map(({ name }) => name)
  );

const isDark = (page) => page.evaluate(() => document.documentElement.dataset.theme === "dark");

/** Switches to dark and back with a tap, and checks that the choice is kept. */
async function checkThemeToggle(page, header) {
  const toggle = page.locator(`${header} [data-theme-toggle]`);
  assert.ok(await toggle.isVisible(), "there is a dark mode button");
  assert.equal(await isDark(page), false);
  const light = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);

  await toggle.tap();
  await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
  assert.equal(await toggle.getAttribute("aria-label"), "Switch to light mode");
  await page.reload();
  assert.equal(await isDark(page), true, "still dark after a reload");
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), light);

  await toggle.tap();
  await page.waitForFunction(() => document.documentElement.dataset.theme !== "dark");
}

for (const phone of PHONES) {
  test(`${phone}: the home page has dark mode and a menu`, async () => {
    const page = await openPhone(phone);
    await page.goto(server.baseUrl);
    await page.locator("#landingMenuToggle").waitFor();
    await checkThemeToggle(page, ".site-nav");
    assert.deepEqual(await outOfReach(page, ".site-nav"), []);

    await page.locator("#landingMenuToggle").tap();
    await page.locator("#landingMenu [data-auth-action=login]").tap();
    await page.locator("#authEmail").waitFor();
    await page.context().close();
  });

  test(`${phone}: the app has dark mode, and no tab is wider than the screen`, async () => {
    // An admin's header has one more button in it than anyone else's.
    for (const account of [user, admin]) {
      const page = await openPhone(phone, account);
      for (const path of account === admin ? [...TABS, "/admin"] : TABS) {
        await page.goto(server.baseUrl + path);
        await page.locator("#logoutButton").waitFor();
        const [content, screen] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
        assert.ok(content <= screen, `${path} is ${content}px wide on a ${screen}px screen`);
        assert.deepEqual(await outOfReach(page, ".appbar"), [], path);
      }
      await checkThemeToggle(page, ".appbar");
      await page.context().close();
    }
  });
}
