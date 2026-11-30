// Settings → Assistant permissions, driven in jsdom against the real API.
import test from "node:test";
import assert from "node:assert/strict";
import { startTestServer } from "./helpers/test-server.mjs";
import { openApp } from "./helpers/ui-harness.mjs";

const server = await startTestServer();
test.after(() => server.close());

async function openPermissions(user) {
  const ui = await openApp(server, { as: user });
  ui.click("#settingsButton");
  await ui.waitFor(() => ui.$$("#permissionList select").length > 0, { message: "the permissions" });
  return ui;
}

const saved = async (user) =>
  Object.fromEntries((await user.get("/api/assistant-permissions")).body.areas.map((area) => [area.key, area.level]));
const shown = (ui) => Object.fromEntries([...ui.$$("#permissionList select")].map((select) => [select.dataset.area, select.value]));
const isSaved = (ui) => ui.waitFor(() => ui.text("#permissionStatus") === "Saved.", { message: "the save" });

test("every area is listed with what it covers, at full control; a choice is saved as it is made", async () => {
  const user = await server.signUp();
  const other = await server.signUp();
  const ui = await openPermissions(user);
  assert.ok(ui.$('.settings-nav a[href="#settingsAssistantAccess"]'));
  assert.deepEqual(shown(ui), await saved(user));
  assert.ok(Object.values(shown(ui)).every((level) => level === "full"));
  assert.equal(ui.$("#permission-bank"), null, "the bank is only an admin's");
  for (const select of ui.$$("#permissionList select")) {
    assert.ok(ui.$(`label[for="${select.id}"]`).textContent);
    assert.ok(ui.$(`#${select.getAttribute("aria-describedby")}`).textContent);
  }

  ui.type("#permission-receipts", "view");
  await isSaved(ui);
  assert.equal((await saved(user)).receipts, "view");
  assert.ok(Object.values(await saved(other)).every((level) => level === "full"));

  // Two made quickly both stick.
  ui.type("#permission-people", "off");
  ui.type("#permission-account", "edit");
  await isSaved(ui);
  assert.deepEqual(shown(ui), await saved(user));
  assert.equal(shown(ui).people, "off");
  assert.equal(shown(ui).account, "edit");
  assert.deepEqual(ui.errors, []);
});

test("the presets set every area at once", async () => {
  const admin = await server.admin();
  const ui = await openPermissions(admin);
  assert.ok(ui.$("#permission-bank") && ui.$("#permission-admin"));
  for (const level of ["off", "view", "full"]) {
    ui.click(`[data-permission-preset="${level}"]`);
    const done = () => Object.values(shown(ui)).every((value) => value === level) && ui.text("#permissionStatus") === "Saved.";
    await ui.waitFor(done, { message: level });
    assert.deepEqual(shown(ui), await saved(admin));
  }
  assert.deepEqual(ui.errors, []);
});

test("a change that cannot be saved goes back to what is in force", async () => {
  const user = await server.signUp();
  const ui = await openPermissions(user);
  // Signed out somewhere else.
  await user.post("/api/auth/logout");
  ui.type("#permission-receipts", "off");
  await ui.waitFor(() => ui.$("#permissionStatus").classList.contains("is-error"), { message: "the error" });
  assert.equal(shown(ui).receipts, "full");
});
