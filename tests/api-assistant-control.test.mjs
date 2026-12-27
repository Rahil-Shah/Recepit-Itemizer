// What assistants can do beyond receipts (server/mcp-control-tools.mjs), and
// the three things that decide whether they may: the connection's scope, the
// account's permissions, and being an admin (server/mcp-registry.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { AREAS, LEVELS } from "../server/assistant-permissions.mjs";
import { TOOLS } from "../server/mcp-registry.mjs";
import { JPEG_DATA_URL, createFakePlaid, startTestServer, stubGemini } from "./helpers/test-server.mjs";

const plaid = createFakePlaid();
const server = await startTestServer({}, { plaid });
test.after(() => server.close());

const ADMIN_TOOLS = TOOLS.filter((tool) => tool.adminOnly).map((tool) => tool.name);

async function rpc(token, method, params, headers = {}) {
  const response = await fetch(`${server.baseUrl}/api/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
  });
  assert.equal(response.status, 200);
  return (await response.json()).result;
}

async function call(token, name, args = {}) {
  const result = await rpc(token, "tools/call", { name, arguments: args });
  const [first] = result.content;
  if (result.isError) return { error: first.text };
  return first.type === "text" ? { data: JSON.parse(first.text) } : { content: result.content };
}

async function ok(token, name, args) {
  const result = await call(token, name, args);
  assert.ok(!result.error, `${name} failed: ${result.error}`);
  return result.data ?? result.content;
}

async function refused(token, name, args, pattern) {
  const result = await call(token, name, args);
  assert.match(result.error ?? "it was allowed", pattern, name);
}

const toolNames = async (token) => (await rpc(token, "tools/list")).tools.map((tool) => tool.name);

async function tokenFor(user, access = "full") {
  const created = await user.post("/api/tokens", { name: `Claude ${access}`, expiresInDays: 30, access });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  return created.body.token;
}

const permit = async (user, permissions) => {
  const saved = await user.put("/api/assistant-permissions", { permissions });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  return Object.fromEntries(saved.body.areas.map((area) => [area.key, area.level]));
};

/** An account with Sam, a photo, and a $10 receipt split evenly. */
async function setup(user, { createdAt } = {}) {
  user ??= await server.signUp({ name: "Rahil" });
  const people = (await user.get("/api/people")).body;
  const me = people.find((person) => person.isSelf) ?? people[0];
  const sam = people.find((person) => person.name === "Sam") ?? (await user.post("/api/people", { name: "Sam" })).body;
  const saved = await user.post("/api/receipts", {
    storeName: "Corner Shop",
    category: "Groceries",
    subtotal: 10,
    tax: 0,
    total: 10,
    imageDataUrl: JPEG_DATA_URL,
    people: [{ clientId: me.id }, { clientId: sam.id }],
    lines: [
      { clientId: "a", label: "GV SHRD MOZZ", amount: 4, isFood: true },
      { clientId: "b", label: "SOAP", amount: 6 }
    ],
    assignments: ["a", "b"].flatMap((line) => [me, sam].map((person) => ({ lineClientId: line, personClientId: person.id, mode: "equal", value: 0 })))
  });
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  if (createdAt) await server.prisma.receipt.update({ where: { id: saved.body.id }, data: { createdAt: new Date(createdAt) } });
  return { user, me, sam, receiptId: saved.body.id, token: await tokenFor(user) };
}

// --- Who may do what ----------------------------------------------------------

test("every tool sits in an area, at a level that area offers", () => {
  const areas = new Map(AREAS.map((area) => [area.key, area]));
  assert.equal(new Set(TOOLS.map((tool) => tool.name)).size, TOOLS.length);
  for (const tool of TOOLS) {
    const area = areas.get(tool.area);
    assert.ok(area, `${tool.name} is in an unknown area`);
    assert.ok(area.levels.includes(tool.level) && tool.level !== "off", `${tool.name}: ${tool.level}`);
    assert.equal(Boolean(tool.adminOnly), Boolean(area.adminOnly), tool.name);
    // View only has to mean that: nothing that writes may sit there.
    assert.equal(tool.level === "view", tool.annotations.readOnlyHint === true && tool.name !== "identify_items", tool.name);
    if (tool.name.match(/^(delete|remove|disconnect|stop|sign_out|forget)/)) {
      assert.equal(tool.level, "full", tool.name);
      assert.equal(tool.annotations.destructiveHint, true, tool.name);
    }
  }
  // Every level an area offers is told apart by at least one tool.
  for (const area of AREAS) {
    for (const level of area.levels.filter((key) => key !== "off")) {
      assert.ok(TOOLS.some((tool) => tool.area === area.key && tool.level === level), `${area.key} ${level}`);
    }
  }
});

test("a connection is held to the scope it was given", async () => {
  const user = await server.signUp();
  const full = await toolNames(await tokenFor(user, "full"));
  assert.deepEqual(full.sort(), TOOLS.map((tool) => tool.name).filter((name) => !ADMIN_TOOLS.includes(name)).sort());

  const write = await tokenFor(user, "write");
  const read = await tokenFor(user, "read");
  assert.ok((await toolNames(write)).includes("update_receipt"));
  assert.ok(!(await toolNames(write)).includes("delete_receipt"));
  assert.ok(!(await toolNames(read)).includes("update_receipt"));
  await refused(write, "get_account", {}, /only approved for reading and correcting receipts.*connect it again/);
  await refused(read, "get_account", {}, /can only read receipts/);

  assert.equal((await user.post("/api/tokens", { name: "x", expiresInDays: 30, access: "everything" })).status, 400);
});

test("an admin's assistant has the bank and admin tools; nobody else's does", async () => {
  const admin = await server.admin();
  assert.deepEqual((await toolNames(await tokenFor(admin))).sort(), TOOLS.map((tool) => tool.name).sort());
  const token = await tokenFor(await server.signUp());
  for (const name of ADMIN_TOOLS) await refused(token, name, {}, /only available to admin accounts/);
});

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

test("each level hides and refuses the tools above it, at once, on a connection already open", async () => {
  const { user, token } = await setup();
  const own = TOOLS.filter((tool) => !tool.adminOnly);
  for (const area of AREAS.filter((area) => !area.adminOnly)) {
    for (const level of area.levels) {
      await permit(user, { [area.key]: level });
      const listed = new Set(await toolNames(token));
      for (const tool of own) {
        const allowed = tool.area !== area.key || LEVELS.indexOf(tool.level) <= LEVELS.indexOf(level);
        assert.equal(listed.has(tool.name), allowed, `${tool.name} with ${area.key} at ${level}`);
      }
      for (const tool of own.filter((tool) => !listed.has(tool.name))) {
        await refused(token, tool.name, {}, /account owner has set ".*" to ".*" for assistants.*Settings → Assistant permissions/);
      }
    }
  }
});

test("an area that is off cannot be reached through another", async () => {
  const { user, token, receiptId } = await setup();
  const line = (await ok(token, "get_receipt", { receipt_id: receiptId })).items[0];

  // A share link shows the receipt, and an editable one changes it.
  await permit(user, { receipts: "view" });
  await ok(token, "create_share_link", { receipt_id: receiptId });
  await refused(token, "create_share_link", { receipt_id: receiptId, can_edit: true }, /share this receipt that way/);
  const { links } = await ok(token, "list_share_links", { receipt_id: receiptId });
  await refused(token, "update_share_link", { receipt_id: receiptId, link_id: links[0].link_id, can_edit: true }, /share this receipt that way/);
  await permit(user, { receipts: "off" });
  await refused(token, "create_share_link", { receipt_id: receiptId }, /share this receipt that way/);
  await refused(token, "identify_items", { receipt_id: receiptId }, /"Receipts" to "Off"/);

  // The food total stays; what was bought does not.
  const expenses = await ok(token, "education_expenses");
  assert.equal(expenses.food_total, 2);
  assert.equal(expenses.food_receipts, undefined);
  assert.match(expenses.notes[0], /receipts are turned off/);

  // New people cannot be added by splitting an item with them.
  await permit(user, { receipts: "full", people: "view" });
  const detail = await ok(token, "get_receipt", { receipt_id: receiptId });
  const split = (person) => ({ receipt_id: receiptId, expected_version: detail.version, line_edits: [{ line_id: line.line_id, split: [{ person }] }] });
  await refused(token, "update_receipt", split("Alex"), /"People" to "View only"/);
  assert.equal((await user.get("/api/people")).body.length, 2);
  await ok(token, "update_receipt", split("Sam"));
});

test("no assistant can raise its own access or pose as the site", async () => {
  const { user, token } = await setup();
  const properties = TOOLS.map((tool) => `${tool.name} ${Object.keys(tool.inputSchema.properties ?? {}).join(" ")}`).join("\n");
  assert.doesNotMatch(properties, /password|permission|api_key|scope|create_token/i);

  // The token opens the MCP endpoint and nothing else.
  const bearer = server.client({ token });
  assert.equal((await bearer.put("/api/assistant-permissions", { permissions: { receipts: "off" } })).status, 401);
  assert.equal((await bearer.post("/api/tokens", { name: "x", expiresInDays: 30, access: "full" })).status, 401);

  // An internal request is told apart by the object itself, not by anything sent.
  const spoof = await fetch(`${server.baseUrl}/api/auth/me`, {
    headers: { "X-User-Id": user.user.id, "X-Internal": "1", "X-Forwarded-For": `account:${user.user.id}`, "X-Forwarded-Host": "internal" }
  });
  assert.equal(spoof.status, 401);
});

// --- Each area ------------------------------------------------------------------

test("receipts: photos, deleting, and nobody else's", async () => {
  const { user, token, receiptId } = await setup();
  const stranger = await setup();

  const [image] = await ok(token, "get_receipt_photo", { receipt_id: receiptId });
  assert.equal(image.type, "image");
  assert.equal(`data:${image.mimeType};base64,${image.data}`, JPEG_DATA_URL);

  for (const [name, args] of [
    ["get_receipt_photo", {}], ["set_receipt_photo", { photo_data_url: null }], ["delete_receipt", {}],
    ["list_share_links", {}], ["create_share_link", {}], ["identify_items", {}]
  ]) {
    assert.ok((await call(stranger.token, name, { receipt_id: receiptId, ...args })).error, name);
  }

  await refused(token, "set_receipt_photo", { receipt_id: receiptId, photo_data_url: "data:text/html;base64,AAAA" }, /must be a base64/);
  await refused(token, "set_receipt_photo", { receipt_id: receiptId }, /required/);
  assert.equal((await ok(token, "set_receipt_photo", { receipt_id: receiptId, photo_data_url: null })).has_photo, false);
  assert.ok((await call(token, "get_receipt_photo", { receipt_id: receiptId })).error);
  assert.equal((await ok(token, "set_receipt_photo", { receipt_id: receiptId, photo_data_url: JPEG_DATA_URL })).has_photo, true);

  // Nor through an assistant: a photo of something else is not kept.
  await user.put("/api/gemini-key", { apiKey: `AIza${"x".repeat(35)}` });
  const restore = stubGemini(() => JSON.stringify({ documentType: "a cat", isReceipt: false }));
  await refused(token, "set_receipt_photo", { receipt_id: receiptId, photo_data_url: JPEG_DATA_URL }, /doesn't look like a receipt/);
  restore();
  await user.delete("/api/gemini-key");

  const deleted = await ok(token, "delete_receipt", { receipt_id: receiptId });
  assert.equal(deleted.store, "Corner Shop");
  assert.equal(deleted.total, 10);
  assert.equal(await server.prisma.receipt.count({ where: { id: receiptId } }), 0);
  assert.equal(await server.prisma.receipt.count({ where: { id: stranger.receiptId } }), 1);
});

test("receipts: category, item details, splits and removing items", async () => {
  const { token, receiptId } = await setup();
  const before = await ok(token, "get_receipt", { receipt_id: receiptId });
  const [cheese, soap] = before.items;
  const base = { receipt_id: receiptId, expected_version: before.version };
  for (const [args, pattern] of [
    [{ line_edits: [{ line_id: cheese.line_id }] }, /changes nothing/],
    [{ line_edits: [{ line_id: "nope", label: "x" }] }, /nope/],
    [{ line_edits: [{ line_id: cheese.line_id, split: [{ person: "Sam" }, { person: "sam" }] }] }, /twice/],
    [{ line_edits: [{ line_id: cheese.line_id, split: [{ person: "Sam", mode: "percentage", value: 140 }] }] }, /100/],
    [{ category: "Yachts" }, /category/]
  ]) {
    await refused(token, "update_receipt", { ...base, ...args }, pattern);
  }

  const { receipt } = await ok(token, "update_receipt", {
    ...base,
    category: "Dining",
    line_edits: [
      { line_id: cheese.line_id, name: "Shredded Mozzarella", is_food: false, split: [{ person: "me", mode: "percentage", value: 75 }, { person: "Sam", mode: "percentage", value: 25 }] }
    ],
    remove_line_ids: [soap.line_id]
  });
  assert.equal(receipt.category, "Dining");
  assert.equal(receipt.items.length, 1);
  assert.equal(receipt.items[0].name, "Shredded Mozzarella");
  assert.equal(receipt.total, 4);
  assert.deepEqual(receipt.who_owes_what.map((person) => person.total ?? person.owes ?? person.share).sort(), [1, 3]);
  const row = await server.prisma.receiptLine.findFirst({ where: { receiptId } });
  assert.equal(row.isFood, false);
});

test("people: add and remove", async () => {
  const { user, token } = await setup();
  const added = await ok(token, "add_person", { name: "Alex" });
  assert.equal(added.name, "Alex");
  assert.deepEqual(await ok(token, "remove_person", { person: "alex" }), { removed: "Alex" });
  await refused(token, "remove_person", { person: "me" }, /./);
  assert.equal((await user.get("/api/people")).body.length, 2);
});

test("sharing: a link opens the receipt until it is stopped", async () => {
  const { token, receiptId } = await setup();
  const link = await ok(token, "create_share_link", { receipt_id: receiptId, expires_in_minutes: 30 });
  assert.ok(link.url.startsWith(`${server.baseUrl}/`));
  assert.equal(link.can_edit, false);
  assert.ok(new Date(link.expires_at) - Date.now() <= 30 * 60_000);
  assert.equal((await ok(token, "update_share_link", { receipt_id: receiptId, link_id: link.link_id, can_edit: true })).can_edit, true);
  assert.equal((await ok(token, "list_share_links", { receipt_id: receiptId })).links.length, 1);
  await ok(token, "stop_sharing", { receipt_id: receiptId, link_id: link.link_id });
  assert.equal((await ok(token, "list_share_links", { receipt_id: receiptId })).links.length, 0);
  await refused(token, "create_share_link", { receipt_id: receiptId, expires_in_minutes: 99999 }, /expires_in_minutes/);
});

test("item names: save, find, forget, and ask Gemini", async () => {
  const { user, token, receiptId } = await setup();
  const saved = await ok(token, "save_item_name", { name: "Shredded Mozzarella", label: "GV SHRD MOZZ 8Z", store: "Corner  Shop" });
  assert.deepEqual(saved, { saved: true, key: "gv shrd mozz", store: "corner shop", name: "Shredded Mozzarella" });
  assert.equal((await ok(token, "save_item_name", { name: "Bananas", item_code: "0004011" })).key, "code:4011");
  await refused(token, "save_item_name", { name: "x", label: "8 OZ" }, /at least one word/);
  assert.equal((await user.get("/api/item-aliases")).body.aliases.length, 2);

  const { names } = await ok(token, "list_item_names", { query: "mozz" });
  assert.equal(names.length, 1);
  await refused(token, "forget_item_name", { key: names[0].key }, /No saved name/);
  await ok(token, "forget_item_name", { key: names[0].key, store: names[0].store });
  assert.equal((await ok(token, "list_item_names")).total_matching, 1);

  // Without a key there is nothing to ask with.
  await refused(token, "identify_items", { receipt_id: receiptId }, /Gemini key/);
  await user.put("/api/gemini-key", { apiKey: `AIza${"x".repeat(35)}` });
  const { items } = await ok(token, "get_receipt", { receipt_id: receiptId });
  const restore = stubGemini(() => ({ items: [{ id: items[0].line_id, name: "Shredded Mozzarella", confidence: 0.9 }] }));
  try {
    const { suggestions } = await ok(token, "identify_items", { receipt_id: receiptId, line_ids: [items[0].line_id] });
    assert.equal(suggestions.length, 1);
    assert.equal(suggestions[0].line_id, items[0].line_id);
    assert.equal(suggestions[0].label, "GV SHRD MOZZ");
  } finally {
    restore();
  }
  assert.equal(await server.prisma.itemAlias.count({ where: { userId: user.user.id } }), 1, "looking up saves nothing");
});

test("expenses: log, change, see and delete rent, and export", async () => {
  const { user, token } = await setup(undefined, { createdAt: "2026-10-12T18:00:00Z" });
  const stranger = await tokenFor(await server.signUp());
  const rent = await ok(token, "add_rent", { month: "2026-10", amount: 1200, property: "Elm St", date: "2026-10-01", photo_data_url: JPEG_DATA_URL });
  assert.equal(rent.month, "2026-10");
  assert.equal(rent.has_photo, true);
  assert.ok((await call(token, "add_rent", { month: "2026-10", amount: 5 })).error, "one payment a month");
  await refused(token, "add_rent", { month: "2026-13", amount: 5 }, /month/);
  await refused(token, "add_rent", { month: "2026-09", amount: 5, transaction_id: "t" }, /./);

  const [photo] = await ok(token, "get_rent_photo", { rent_id: rent.rent_id });
  assert.equal(photo.type, "image");
  for (const name of ["get_rent_photo", "delete_rent"]) assert.ok((await call(stranger, name, { rent_id: rent.rent_id })).error, name);
  assert.equal((await ok(token, "update_rent", { rent_id: rent.rent_id, amount: 1250.5, photo_data_url: null })).amount, 1250.5);
  await refused(token, "update_rent", { rent_id: rent.rent_id }, /Nothing to change/);

  const month = await ok(token, "education_expenses", { month: "2026-10" });
  assert.equal(month.food_total, 2, "the owner's half of the cheese");
  assert.equal(month.rent_total, 1250.5);
  assert.equal(month.total, 1252.5);
  assert.equal(month.food_receipts.length, 1);
  assert.equal((await ok(token, "education_expenses", { month: "2026-09" })).total, 0);

  const { url } = await ok(token, "export_education_expenses", { month: "2026-10", format: "xlsx" });
  assert.equal((await fetch(url)).status, 401, "the link is no use without being signed in");
  assert.equal((await user.get(url.slice(server.baseUrl.length), { raw: true })).status, 200);
  await refused(token, "export_education_expenses", {}, /./);

  assert.deepEqual(await ok(token, "delete_rent", { rent_id: rent.rent_id }), { deleted: true });
  assert.equal(await server.prisma.rentEntry.count({ where: { userId: user.user.id } }), 0);
});

test("budget: the owner's own share by month and category", async () => {
  const { token } = await setup(undefined, { createdAt: "2026-10-12T18:00:00Z" });
  const { months, bank_transactions_included: bank } = await ok(token, "spending_summary", { month: "2026-11", months: 3 });
  assert.equal(bank, false);
  assert.deepEqual(months, [{ month: "2026-10", total: 5, categories: [{ category: "Groceries", amount: 5 }] }]);
  assert.deepEqual((await ok(token, "spending_summary", { month: "2026-11" })).months, []);
  await refused(token, "spending_summary", { month: "October" }, /YYYY-MM/);
  assert.equal((await ok(token, "categorize_month", { month: "2020-01" })).updated, 0);
});

test("bank: list, sync, flag, link, log rent, and disconnect", async () => {
  const admin = await server.admin();
  const { token, receiptId } = await setup(admin, { createdAt: "2026-09-15T18:00:00Z" });
  await admin.post("/api/plaid/exchange", { publicToken: "pub-1", metadata: { institution: { name: "Chase", institution_id: "ins_1" } } });
  const txn = (id, amount, name) => ({ transaction_id: id, account_id: "acc-1", date: "2026-09-15", name, amount, personal_finance_category: { primary: "FOOD_AND_DRINK" } });
  plaid.pages.push({ added: [txn("t1", 10, "CORNER SHOP"), txn("t2", 900, "ELM ST RENT")], modified: [], removed: [], next_cursor: "c1", has_more: false });

  assert.equal((await ok(token, "sync_bank")).imported, 2);
  const { banks } = await ok(token, "list_banks");
  assert.equal(banks[0].name, "Chase");
  const shop = (await ok(token, "list_transactions", { search: "corner" })).transactions[0];
  assert.equal(shop.amount, -10);
  const rentTxn = (await ok(token, "list_transactions", { search: "rent", from: "2026-09-01", to: "2026-09-30" })).transactions[0];

  await ok(token, "set_transaction_food", { transaction_id: rentTxn.transaction_id, is_food: true });
  assert.equal((await ok(token, "education_expenses", { month: "2026-09" })).food_transactions.length, 1);
  await ok(token, "set_transaction_food", { transaction_id: rentTxn.transaction_id, is_food: false });

  await ok(token, "link_receipt", { receipt_id: receiptId, transaction_id: shop.transaction_id });
  assert.equal((await ok(token, "list_transactions", { linked: true })).transactions[0].linked_receipt_id, receiptId);
  // The receipt and its charge are one purchase.
  assert.equal((await ok(token, "spending_summary", { month: "2026-09" })).months[0].total, 910);

  // With the bank off, its figures stay out of the other areas' answers.
  await permit(admin, { bank: "off" });
  const summary = await ok(token, "spending_summary", { month: "2026-09" });
  assert.equal(summary.bank_transactions_included, false);
  assert.equal(summary.months[0].total, 5);
  assert.match(summary.note, /turned off/);
  await refused(token, "add_rent", { month: "2026-09", amount: 900, transaction_id: rentTxn.transaction_id }, /"Bank" to "Off"/);
  await permit(admin, { bank: "full" });

  const rent = await ok(token, "add_rent", { month: "2026-09", amount: 900, transaction_id: rentTxn.transaction_id });
  assert.equal(rent.transaction_id, rentTxn.transaction_id);
  await ok(token, "unlink_receipt", { receipt_id: receiptId });
  assert.match((await ok(token, "export_spending")).url, /\/api\/spending\/export$/);

  await ok(token, "disconnect_bank", { bank_id: banks[0].bank_id });
  assert.equal((await ok(token, "list_transactions")).total_matching, 0);
});

test("account: profile, sign-ins, assistants and the Gemini key", async () => {
  const { user, token } = await setup();
  const reader = await tokenFor(user, "read");
  const account = await ok(token, "get_account");
  assert.equal(account.email, user.user.email);
  assert.equal(account.receipts_saved, 1);
  assert.equal(account.assistants.length, 2);
  assert.ok(!JSON.stringify(account).includes(token.slice(11)));

  assert.equal((await ok(token, "update_profile", { name: "R. S." })).name, "R. S.");
  const gone = account.assistants.find((assistant) => assistant.access.length === 1);
  await ok(token, "disconnect_assistant", { assistant_id: gone.assistant_id, kind: "token" });
  assert.equal((await fetch(`${server.baseUrl}/api/mcp`, { method: "POST", headers: { Authorization: `Bearer ${reader}`, "Content-Type": "application/json" }, body: "{}" })).status, 401);
  assert.equal((await ok(token, "remove_gemini_key")).removed, true);

  assert.equal((await ok(token, "sign_out_everywhere")).signed_out, 1);
  assert.equal((await user.get("/api/auth/me")).status, 401);
  await ok(token, "get_account");
});

test("admin: the overview, accounts, and signing one out", async () => {
  const admin = await server.admin();
  const token = await tokenFor(admin);
  const { user, token: theirs } = await setup();
  assert.ok(await ok(token, "admin_overview"));
  const { accounts } = await ok(token, "admin_list_accounts", { search: user.user.email });
  assert.equal(accounts.length, 1);
  assert.equal((await ok(token, "admin_get_account", { account_id: accounts[0].account_id })).email, user.user.email);
  assert.equal((await ok(token, "admin_sign_out_account", { account_id: accounts[0].account_id })).sessions_ended >= 1, true);
  assert.equal((await user.get("/api/auth/me")).status, 401);
  assert.equal((await fetch(`${server.baseUrl}/api/mcp`, { method: "POST", headers: { Authorization: `Bearer ${theirs}` } })).status, 401);
});
