import test from "node:test";
import assert from "node:assert/strict";
import { startTestServer } from "./helpers/test-server.mjs";
import { openApp } from "./helpers/ui-harness.mjs";

const server = await startTestServer();
test.after(() => server.close());

test("each tab has its own address: it opens there, and moving tabs moves the address", async () => {
  const ui = await openApp(server, { as: await server.signUp(), path: "/history" });
  assert.equal(ui.document.body.dataset.tab, "history");
  assert.equal(ui.window.location.pathname, "/history");

  ui.click("#tabBudgeting");
  await ui.settle();
  assert.equal(ui.window.location.pathname, "/budgets");

  ui.click("#settingsButton");
  assert.equal(ui.window.location.pathname, "/settings");
});

test("the bare address opens the start tab and names it", async () => {
  const ui = await openApp(server, { as: await server.signUp() });
  assert.equal(ui.window.location.pathname, "/split");
  assert.equal(ui.document.body.dataset.tab, "receipts");
});

test("the server answers every tab's address with the app page", async () => {
  for (const page of ["/split", "/history", "/budgets", "/settings", "/admin", "/home"]) {
    const response = await fetch(`${server.baseUrl}${page}`);
    assert.equal(response.status, 200, page);
    assert.match(await response.text(), /<title>Receipt Ring<\/title>/, page);
  }
});
