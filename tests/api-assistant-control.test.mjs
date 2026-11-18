// What an account's owner lets AI assistants do (server/assistant-permissions.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { AREAS } from "../server/assistant-permissions.mjs";
import { createFakePlaid, startTestServer } from "./helpers/test-server.mjs";

const plaid = createFakePlaid();
const server = await startTestServer({}, { plaid });
test.after(() => server.close());

const permit = async (user, permissions) => {
  const saved = await user.put("/api/assistant-permissions", { permissions });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  return Object.fromEntries(saved.body.areas.map((area) => [area.key, area.level]));
};

// --- Who may do what ----------------------------------------------------------

test("permissions start at full, are saved one area at a time, and belong to one account", async () => {
  const user = await server.signUp();
  const other = await server.signUp();
  assert.equal((await server.client().get("/api/assistant-permissions")).status, 401);

  const start = await user.get("/api/assistant-permissions");
  assert.equal(start.headers.get("cache-control"), "no-store");
  assert.deepEqual(start.body.areas.map((area) => area.key), AREAS.filter((area) => !area.adminOnly).map((area) => area.key));
  assert.ok(start.body.areas.every((area) => area.level === "full"));
  assert.equal((await (await server.admin()).get("/api/assistant-permissions")).body.areas.length, AREAS.length);

  await Promise.all([permit(user, { receipts: "view" }), permit(user, { people: "off" }), permit(user, { budget: "view" })]);
  const levels = await permit(user, { people: "edit" });
  assert.deepEqual(levels, { receipts: "view", people: "edit", sharing: "full", items: "full", expenses: "full", budget: "view", account: "full" });
  assert.ok((await other.get("/api/assistant-permissions")).body.areas.every((area) => area.level === "full"));

  for (const permissions of [
    undefined, null, [], {}, "full",
    { receipts: "everything" }, { receipts: null }, { nothing: "full" }, { __proto__x: "full" }, { constructor: "full" },
    { sharing: "edit" }, // Not a level of its own there.
    { bank: "off" } // Not an admin.
  ]) {
    assert.equal((await user.put("/api/assistant-permissions", { permissions })).status, 400, JSON.stringify(permissions));
  }
  assert.equal((await user.put("/api/assistant-permissions", { permissions: { receipts: "off", nothing: "full" } })).status, 400);
  assert.equal((await user.get("/api/assistant-permissions")).body.areas[0].level, "view", "a refused change saves nothing");
});
