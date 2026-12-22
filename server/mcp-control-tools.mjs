// The MCP tools for everything in the app that is not reading or correcting a
// receipt (those are in server/mcp-tools.mjs): deleting receipts, photos,
// people, share links, item names, rent and education expenses, budgets, the
// bank, the account itself and the admin tools.
//
// Most of them run the app's own route (ctx.api, see server/internal-request.mjs),
// so an assistant gets the same validation, ownership checks, admin checks and
// limits as the button it stands in for. Each names the area and level it needs
// in the owner's table of what assistants may do (server/assistant-permissions.mjs);
// one that touches a second area checks that too, with ctx.need.
//
// Deliberately not here, whatever the table says:
//
//   - Changing the password or deleting the account. Both ask for the current
//     password, and a password does not belong in a chat.
//   - Saving a Gemini key, for the same reason.
//   - Changing the permissions, or creating a token. An assistant that could
//     raise its own access would make the table meaningless.
//   - Linking a new bank. Plaid only does that in a browser, with the owner
//     signing in to the bank.

import { maxReceiptsPerUser } from "./access.mjs";
import { SCOPE_FULL } from "./api-tokens.mjs";
import { parseExportPeriod } from "./education-export.mjs";
import { codeKey, labelKey, storeKey } from "./label-key.mjs";
import { normalizeStoredItemCode } from "./identification.mjs";
import { MAX_IMAGE_CHARS, parseImageDataUrl } from "./photos.mjs";
import { mayKeepPhoto, NOT_A_RECEIPT_MESSAGE } from "./receipt-photo.mjs";
import { summarizeSpending } from "./spending-summary.mjs";
import {
  ToolError,
  amount,
  bool,
  checkKeys,
  choice,
  dateArg,
  dateRange,
  day,
  fromCents,
  id,
  integer,
  list,
  monthArg,
  text,
  toCents
} from "./mcp-args.mjs";
import { READ_ONLY, dateProps, findPerson, loadReceipt, normalizeReceipt, receiptSelect, splitOf } from "./mcp-tools.mjs";

const CHANGES = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const ADDS = { ...CHANGES, idempotentHint: false };
const DESTROYS = { ...CHANGES, destructiveHint: true };
// Reaches out to Gemini, Plaid or the public web.
const OUTSIDE = { openWorldHint: true };

const MAX_TRANSACTIONS = 200;
const MAX_IDENTIFY = 120;
const MAX_SUMMARY_MONTHS = 24;
const MAX_CATEGORIZE = 400;
// A serverless response is capped at 4.5 MB, and base64 is sent as it is.
const MAX_PHOTO_RESPONSE = 4 * 1024 * 1024;

/** A tool result that is not JSON text: the content blocks to send as they are. */
export class ToolContent {
  constructor(content) {
    this.content = content;
  }
}

const object = (properties = {}, required = []) => ({
  type: "object",
  properties,
  ...(required.length > 0 ? { required } : {}),
  additionalProperties: false
});
const receiptId = { type: "string", description: "From list_receipts." };
const monthProp = { type: "string", description: "YYYY-MM." };
const photoProp = {
  type: ["string", "null"],
  description: "The file as a base64 data URL (JPEG, PNG, WebP or PDF, up to about 1.4 MB), or null to take the saved one off."
};

const tool = (name, title, area, level, annotations, description, inputSchema, run, extra = {}) => ({
  name,
  title,
  area,
  level,
  annotations,
  description,
  inputSchema,
  scope: SCOPE_FULL,
  run: async (args, ctx) => {
    checkKeys(args, Object.keys(inputSchema.properties));
    return run(args, ctx);
  },
  ...extra
});
const ADMIN = { adminOnly: true };

/** A stored photo as something the assistant can look at. */
async function photoContent(ctx, path, uri) {
  const { body, headers } = await ctx.file(path);
  const mimeType = String(headers["content-type"]);
  const data = body.toString("base64");
  if (data.length > MAX_PHOTO_RESPONSE) throw new ToolError("That photo is too large to send here. Open it in the app instead.");
  return new ToolContent([
    mimeType.startsWith("image/") ? { type: "image", data, mimeType } : { type: "resource", resource: { uri, mimeType, blob: data } }
  ]);
}

function photoArg(value, name) {
  if (value === null) return null;
  if (typeof value !== "string" || value.length > MAX_IMAGE_CHARS || !parseImageDataUrl(value)) {
    throw new ToolError(`${name} must be a base64 JPEG, PNG, WebP or PDF data URL.`);
  }
  return value;
}

/** The month a date falls in, as YYYY-MM. */
const monthOf = (date) => day(date).slice(0, 7);

function monthBounds({ year, month }, count = 1) {
  return { gte: new Date(Date.UTC(year, month - count, 1)), lt: new Date(Date.UTC(year, month, 1)) };
}

const ownTransactions = (ctx) => ({ account: { connection: { userId: ctx.userId } } });

function rentEntry(entry) {
  return {
    rent_id: entry.id,
    month: `${entry.year}-${String(entry.month).padStart(2, "0")}`,
    amount: entry.amount,
    property: entry.propertyName,
    date: entry.date,
    has_photo: entry.hasPhoto,
    ...(entry.bankTransactionId ? { transaction_id: entry.bankTransactionId } : {})
  };
}

function shareLink(share) {
  return { link_id: share.id, can_edit: share.canEdit, expires_at: share.expiresAt, created_at: share.createdAt };
}

function account(user) {
  return {
    account_id: user.id,
    email: user.email,
    name: user.name,
    is_admin: user.isAdmin,
    ...Object.fromEntries(Object.entries(user).filter(([key]) => !["id", "email", "name", "isAdmin"].includes(key)))
  };
}

const RECEIPTS = [
  tool("get_receipt_photo", "See a receipt photo", "receipts", "view", READ_ONLY,
    "The photo saved with a receipt, to look at or check against its items. get_receipt says whether there is one (has_photo).",
    object({ receipt_id: receiptId }, ["receipt_id"]),
    (args, ctx) => {
      const receipt = id(args.receipt_id, "receipt_id");
      return photoContent(ctx, `/receipts/${receipt}/image`, `receipt-ring://receipts/${receipt}/photo`);
    }
  ),
  tool("set_receipt_photo", "Change a receipt photo", "receipts", "edit", { ...CHANGES, destructiveHint: true },
    "Attach a photo to a saved receipt, replacing any it has, or take the photo off. Only useful when you hold the file itself.",
    object({ receipt_id: receiptId, photo_data_url: photoProp }, ["receipt_id", "photo_data_url"]),
    async (args, ctx) => {
      if (args.photo_data_url === undefined) throw new ToolError("photo_data_url is required (null takes the photo off).");
      const value = photoArg(args.photo_data_url, "photo_data_url");
      const photo = value ? parseImageDataUrl(value) : null;
      if (!(await mayKeepPhoto(ctx.prisma, { userId: ctx.userId, photo }))) throw new ToolError(NOT_A_RECEIPT_MESSAGE);
      const { count } = await ctx.prisma.receipt.updateMany({
        where: { id: id(args.receipt_id, "receipt_id"), userId: ctx.userId },
        data: { imageData: photo?.data ?? null, imageMimeType: photo?.mimeType ?? null }
      });
      if (count === 0) throw new ToolError(`No receipt with id ${args.receipt_id}. Use list_receipts to find it.`);
      return { updated: true, has_photo: Boolean(photo), note: "The receipt's version changed: read it again before update_receipt." };
    }
  ),
  tool("delete_receipt", "Delete a receipt", "receipts", "full", DESTROYS,
    "Delete a saved receipt for good, with its photo, splits and share links. It cannot be undone, so confirm the exact receipt with the user first.",
    object({ receipt_id: receiptId }, ["receipt_id"]),
    async (args, ctx) => {
      const receipt = await loadReceipt(ctx, id(args.receipt_id, "receipt_id"));
      await ctx.api("DELETE", `/receipts/${receipt.id}`);
      return { deleted: true, store: receipt.storeName, date: day(receipt.createdAt), total: receipt.total };
    }
  )
];

const PEOPLE = [
  tool("add_person", "Add a person", "people", "edit", CHANGES,
    "Add someone to the people the user splits receipts with. An account can have ten, the owner included.",
    object({ name: { type: "string" } }, ["name"]),
    async (args, ctx) => {
      const person = await ctx.api("POST", "/people", { name: text(args.name, "name", { required: true }) });
      return { person_id: person.id, name: person.name };
    }
  ),
  tool("remove_person", "Remove a person", "people", "full", DESTROYS,
    "Remove someone from the user's people. This also takes them off every saved receipt, so what they owed on past splits is lost. Confirm with the user first.",
    object({ person: { type: "string", description: "A name or person_id from list_people." } }, ["person"]),
    async (args, ctx) => {
      const person = await findPerson(ctx, args.person, "person");
      await ctx.api("DELETE", `/people/${person.id}`);
      return { removed: person.name };
    }
  )
];

/**
 * A link opens the receipt to whoever holds it, the assistant included, so it
 * cannot give more than the assistant may already do with the receipt itself.
 */
function needReceiptFor(ctx, canEdit) {
  ctx.need("receipts", canEdit ? "edit" : "view", "Not allowed to share this receipt that way");
}

const SHARING = [
  tool("list_share_links", "List a receipt's share links", "sharing", "view", READ_ONLY,
    "The live public links to a receipt, when each expires and whether it allows editing. The addresses themselves are not stored, so they cannot be shown again.",
    object({ receipt_id: receiptId }, ["receipt_id"]),
    async (args, ctx) => ({ links: (await ctx.api("GET", `/receipts/${id(args.receipt_id, "receipt_id")}/shares`)).map(shareLink) })
  ),
  tool("create_share_link", "Create a share link", "sharing", "full", { ...ADDS, ...OUTSIDE },
    "Create a public link to one receipt. Anyone who has it can see the items, totals and names on the split until it expires, and change them if can_edit is true. Only call this when the user asked to share that receipt. The address is shown once.",
    object(
      {
        receipt_id: receiptId,
        expires_in_minutes: { type: "integer", minimum: 1, maximum: 43200, default: 1440, description: "Up to 30 days (43200). A day if left out." },
        can_edit: { type: "boolean", default: false }
      },
      ["receipt_id"]
    ),
    async (args, ctx) => {
      const canEdit = bool(args.can_edit, "can_edit");
      needReceiptFor(ctx, canEdit);
      const share = await ctx.api("POST", `/receipts/${id(args.receipt_id, "receipt_id")}/shares`, {
        expiresInMinutes: integer(args.expires_in_minutes, "expires_in_minutes", { min: 1, max: 43200, fallback: 1440 }),
        canEdit
      });
      return { url: `${ctx.origin}${share.path}`, ...shareLink(share) };
    }
  ),
  tool("update_share_link", "Change a share link", "sharing", "full", { ...CHANGES, ...OUTSIDE },
    "Turn editing on or off for a live share link.",
    object({ receipt_id: receiptId, link_id: { type: "string" }, can_edit: { type: "boolean" } }, ["receipt_id", "link_id", "can_edit"]),
    async (args, ctx) => {
      if (args.can_edit === undefined) throw new ToolError("can_edit is required.");
      const canEdit = bool(args.can_edit, "can_edit");
      if (canEdit) needReceiptFor(ctx, true);
      return shareLink(await ctx.api("PATCH", `/receipts/${id(args.receipt_id, "receipt_id")}/shares/${id(args.link_id, "link_id")}`, { canEdit }));
    }
  ),
  tool("stop_sharing", "Stop a share link", "sharing", "full", DESTROYS,
    "End a share link straight away. Whoever has it can no longer open the receipt.",
    object({ receipt_id: receiptId, link_id: { type: "string" } }, ["receipt_id", "link_id"]),
    async (args, ctx) => {
      await ctx.api("DELETE", `/receipts/${id(args.receipt_id, "receipt_id")}/shares/${id(args.link_id, "link_id")}`);
      return { stopped: true };
    }
  )
];

/** Where a name is filed: under the item code when there is one, else the label. */
function nameKey(args) {
  const code = text(args.item_code, "item_code", { max: 40 });
  if (code) {
    if (!normalizeStoredItemCode(code)) throw new ToolError("item_code must be 1-20 digits.");
    return codeKey(code);
  }
  const key = labelKey(text(args.label, "label", { required: true }));
  if (!key) throw new ToolError("label needs at least one word that is not a size or a code.");
  return key;
}
const storeArg = (args) => storeKey(text(args.store, "store", { max: 120 }) ?? "");

const ITEMS = [
  tool("list_item_names", "List saved item names", "items", "view", READ_ONLY,
    "The names the user confirmed for receipt shorthand, used to name the same item on later receipts.",
    object({ query: { type: "string", description: "Part of the name or the shorthand." } }),
    async (args, ctx) => {
      const query = text(args.query, "query", { max: 100 })?.toLowerCase();
      const { aliases } = await ctx.api("GET", "/item-aliases");
      const found = aliases.filter((alias) => !query || `${alias.resolvedName} ${alias.lookupKey}`.toLowerCase().includes(query));
      return {
        total_matching: found.length,
        names: found.slice(0, 200).map((alias) => ({
          key: alias.lookupKey,
          store: alias.storeKey || null,
          name: alias.resolvedName,
          ...(alias.brand ? { brand: alias.brand } : {}),
          ...(alias.size ? { size: alias.size } : {}),
          times_confirmed: alias.timesConfirmed
        }))
      };
    }
  ),
  tool("save_item_name", "Save an item name", "items", "full", CHANGES,
    "Remember what a receipt's shorthand means, so the app names the item by itself on later receipts. Give the item code when one was printed, otherwise the label. To name an item on one receipt, use update_receipt's line_edits.",
    object(
      {
        name: { type: "string", description: "What the item actually is." },
        label: { type: "string", description: "The shorthand as printed." },
        item_code: { type: "string" },
        store: { type: "string", description: "The store it applies at. Leave out for any store." },
        brand: { type: "string" },
        size: { type: "string" }
      },
      ["name"]
    ),
    async (args, ctx) => {
      const saved = await ctx.api("PUT", "/item-aliases", {
        lookupKey: nameKey(args),
        storeKey: storeArg(args),
        resolvedName: text(args.name, "name", { required: true }),
        brand: text(args.brand, "brand", { max: 80 }) ?? "",
        size: text(args.size, "size", { max: 40 }) ?? ""
      });
      return { saved: true, key: saved.lookupKey, store: saved.storeKey || null, name: saved.resolvedName };
    }
  ),
  tool("forget_item_name", "Forget an item name", "items", "full", DESTROYS,
    "Forget a saved item name. Names already on saved receipts stay.",
    object(
      { key: { type: "string", description: "The key from list_item_names." }, store: { type: "string", description: "Its store, if it has one." } },
      ["key"]
    ),
    async (args, ctx) => {
      const query = new URLSearchParams({ lookupKey: text(args.key, "key", { required: true }), storeKey: storeArg(args) });
      const { deleted } = await ctx.api("DELETE", `/item-aliases?${query}`);
      if (deleted === 0) throw new ToolError("No saved name with that key and store. Use list_item_names to find it.");
      return { forgotten: true };
    }
  ),
  tool("identify_items", "Look up what items are", "items", "full", { ...READ_ONLY, idempotentHint: false, ...OUTSIDE },
    "Ask Gemini what the shorthand on a saved receipt stands for, using item codes, prices and the store. Uses the account's Gemini quota. Saves nothing: show the user the suggestions, then write the ones they accept with update_receipt's line_edits (name).",
    object(
      { receipt_id: receiptId, line_ids: { type: "array", items: { type: "string" }, description: "Only these items. Otherwise every item without a name." } },
      ["receipt_id"]
    ),
    async (args, ctx) => {
      ctx.need("receipts", "view");
      const receipt = await loadReceipt(ctx, id(args.receipt_id, "receipt_id"));
      const wanted = new Set(list(args.line_ids, "line_ids", { max: MAX_IDENTIFY }).map((value, index) => id(value, `line_ids[${index}]`)));
      const lines = receipt.lines.filter((line) => (wanted.size > 0 ? wanted.has(line.id) : !line.ignored && !line.name)).slice(0, MAX_IDENTIFY);
      if (lines.length === 0) return { suggestions: [], note: wanted.size > 0 ? "None of those items are on this receipt." : "Every item already has a name." };
      const { items, grounded } = await ctx.api("POST", "/items/identify", {
        storeName: receipt.storeName ?? "",
        items: lines.map((line) => ({ id: line.id, label: line.label, itemCode: line.itemCode ?? "", amount: line.amount }))
      });
      const labels = new Map(lines.map((line) => [line.id, line.label]));
      return {
        searched_the_web: grounded,
        suggestions: items.map(({ id: lineId, ...suggestion }) => ({ line_id: lineId, label: labels.get(lineId), ...suggestion }))
      };
    }
  )
];

const rentProps = {
  amount: { type: "number" },
  property: { type: "string", description: "The property or landlord." },
  date: { type: "string", description: "The day it was paid, YYYY-MM-DD." },
  photo_data_url: { ...photoProp, description: `Proof of payment. ${photoProp.description}` }
};

const EXPENSES = [
  tool("education_expenses", "Education expenses", "expenses", "view", READ_ONLY,
    "What the user spent on food and rent, as the app counts it for education (529) expenses: their own share of the food on each receipt, bank transactions flagged as food, and rent payments. For one month, or all time.",
    object({ month: monthProp }),
    async (args, ctx) => {
      const month = monthArg(args.month, "month");
      const query = month ? `?month=${month.value}` : "";
      // Food-flagged bank transactions are only counted when the owner lets
      // assistants see the bank.
      const bank = ctx.may("bank", "view");
      const food = await ctx.api("GET", `/receipts/food-summary${query}`, undefined, { isAdmin: ctx.isAdmin && bank });
      const rent = await ctx.api("GET", `/rent-entries/summary${query}`);
      const receipts = ctx.may("receipts", "view");
      const notes = [
        ...(ctx.isAdmin && !bank ? ["Bank transactions flagged as food are left out: the bank is turned off for assistants."] : []),
        ...(receipts ? [] : ["The receipts behind the food total are left out: receipts are turned off for assistants."])
      ];
      return {
        month: month?.value ?? "all time",
        food_total: fromCents(toCents(food.foodTotal)),
        rent_total: fromCents(toCents(rent.rentTotal)),
        total: fromCents(toCents(food.foodTotal) + toCents(rent.rentTotal)),
        ...(notes.length > 0 ? { notes } : {}),
        ...(receipts ? { food_receipts: food.foodReceipts } : {}),
        food_transactions: food.foodTransactions,
        rent: rent.entries.map(rentEntry)
      };
    }
  ),
  tool("export_education_expenses", "Export education expenses", "expenses", "view", READ_ONLY,
    "A link that downloads the education expenses for a month or a year as a PDF or spreadsheet, photos included. It only works for the user, in a browser where they are signed in to Receipt Ring, so give it to them to open.",
    object({ month: monthProp, year: { type: "string", description: "YYYY, instead of a month." }, format: { type: "string", enum: ["pdf", "xlsx"], default: "pdf" } }),
    async (args, ctx) => {
      const period = Object.fromEntries(["month", "year"].filter((key) => args[key] !== undefined).map((key) => [key, text(args[key], key, { required: true, max: 10 })]));
      const { error } = parseExportPeriod(period);
      if (error) throw new ToolError(error);
      const query = new URLSearchParams({ ...period, format: choice(args.format, "format", ["pdf", "xlsx"], "pdf") });
      return { url: `${ctx.origin}/api/education-expenses/export?${query}` };
    }
  ),
  tool("get_rent_photo", "See a proof of payment", "expenses", "view", READ_ONLY,
    "The proof of payment saved with a rent payment (has_photo).",
    object({ rent_id: { type: "string" } }, ["rent_id"]),
    (args, ctx) => {
      const rent = id(args.rent_id, "rent_id");
      return photoContent(ctx, `/rent-entries/${rent}/photo`, `receipt-ring://rent/${rent}/photo`);
    }
  ),
  tool("add_rent", "Log a rent payment", "expenses", "edit", ADDS,
    "Log a rent payment. There is one per month; change that one with update_rent if the month already has it. An admin account can log it from a bank transaction by passing its id.",
    object(
      { month: monthProp, ...rentProps, photo_data_url: { ...rentProps.photo_data_url, type: "string" }, transaction_id: { type: "string", description: "The bank transaction it was paid with, from list_transactions." } },
      ["month", "amount"]
    ),
    async (args, ctx) => {
      const month = monthArg(args.month, "month", { required: true });
      const date = dateArg(args.date, "date");
      if (args.transaction_id !== undefined) ctx.need("bank", "edit");
      return rentEntry(
        await ctx.api("POST", "/rent-entries", {
          year: month.year,
          month: month.month,
          amount: amount(args.amount, "amount", { required: true }),
          propertyName: text(args.property, "property"),
          ...(date ? { date: day(date) } : {}),
          ...(args.photo_data_url != null ? { photoDataUrl: photoArg(args.photo_data_url, "photo_data_url") } : {}),
          ...(args.transaction_id !== undefined ? { bankTransactionId: id(args.transaction_id, "transaction_id") } : {})
        })
      );
    }
  ),
  tool("update_rent", "Change a rent payment", "expenses", "edit", CHANGES,
    "Change a rent payment's amount, property, date or proof of payment. A date in another month moves the payment to that month.",
    object({ rent_id: { type: "string" }, ...rentProps }, ["rent_id"]),
    async (args, ctx) => {
      const rent = id(args.rent_id, "rent_id");
      const date = dateArg(args.date, "date");
      const changes = {
        ...(args.amount !== undefined ? { amount: amount(args.amount, "amount", { required: true }) } : {}),
        ...(args.property !== undefined ? { propertyName: text(args.property, "property") } : {}),
        ...(date ? { date: day(date) } : {}),
        ...(args.photo_data_url !== undefined ? { photoDataUrl: photoArg(args.photo_data_url, "photo_data_url") } : {})
      };
      if (Object.keys(changes).length === 0) throw new ToolError("Nothing to change: give amount, property, date or photo_data_url.");
      return rentEntry(await ctx.api("PATCH", `/rent-entries/${rent}`, changes));
    }
  ),
  tool("delete_rent", "Delete a rent payment", "expenses", "full", DESTROYS,
    "Delete a rent payment and its proof of payment for good. Confirm with the user first.",
    object({ rent_id: { type: "string" } }, ["rent_id"]),
    async (args, ctx) => {
      await ctx.api("DELETE", `/rent-entries/${id(args.rent_id, "rent_id")}`);
      return { deleted: true };
    }
  )
];

const BUDGET = [
  tool("spending_summary", "Spending by month", "budget", "view", READ_ONLY,
    "What the user spent each month by category, as the Budget tab shows it: their own share of each receipt, plus bank spending on an admin account. A receipt attached to a bank transaction is counted once.",
    object({
      month: { type: "string", description: "YYYY-MM, the last month to show. This month if left out." },
      months: { type: "integer", minimum: 1, maximum: MAX_SUMMARY_MONTHS, default: 6, description: "How many months, ending there." }
    }),
    async (args, ctx) => {
      const last = monthArg(args.month, "month") ?? monthArg(monthOf(new Date()), "month");
      const count = integer(args.months, "months", { min: 1, max: MAX_SUMMARY_MONTHS, fallback: args.month === undefined ? 6 : 1 });
      const range = monthBounds(last, count);
      const bank = ctx.isAdmin && ctx.may("bank", "view");
      const [receipts, attached, transactions] = await Promise.all([
        ctx.prisma.receipt.findMany({ where: { userId: ctx.userId, createdAt: range }, select: { ...receiptSelect, budgetCategory: true } }),
        // Looked up for every receipt in range, since the charge for one saved
        // on the 31st may post in the next month.
        bank
          ? ctx.prisma.bankTransaction.findMany({
              where: { ...ownTransactions(ctx), linkedReceipt: { is: { createdAt: range } } },
              select: { linkedReceiptId: true }
            })
          : [],
        bank
          ? ctx.prisma.bankTransaction.findMany({
              where: { ...ownTransactions(ctx), date: range },
              select: { date: true, amount: true, category: true, budgetCategory: true, linkedReceiptId: true }
            })
          : []
      ]);
      const linked = new Set(attached.map((txn) => txn.linkedReceiptId));
      const months = summarizeSpending(
        receipts
          .filter((receipt) => !linked.has(receipt.id))
          .map((row) => {
            const receipt = normalizeReceipt(row);
            const self = receipt.people.find((person) => person.isSelf);
            const split = self && receipt.lines.some((line) => line.assignments.length > 0);
            const mine = split ? splitOf(receipt).totals.find((total) => total.personId === self.id)?.finalTotal : receipt.total;
            return { id: receipt.id, month: monthOf(receipt.createdAt), category: receipt.category, budgetCategory: row.budgetCategory, amount: mine ?? 0 };
          }),
        transactions.map((txn) => ({ ...txn, month: monthOf(txn.date), amount: Number(txn.amount) }))
      );
      return {
        months,
        bank_transactions_included: bank,
        ...(ctx.isAdmin && !bank ? { note: "Bank spending is left out: the bank is turned off for assistants." } : {})
      };
    }
  ),
  tool("categorize_month", "Re-sort a month's budget", "budget", "full", { ...CHANGES, ...OUTSIDE },
    "Have Gemini sort a month's receipts (and, on an admin account, bank transactions) into budget categories, replacing its earlier guesses. Uses the account's Gemini quota.",
    object({ month: monthProp }, ["month"]),
    async (args, ctx) => {
      const month = monthArg(args.month, "month", { required: true });
      const range = monthBounds(month);
      const bank = ctx.isAdmin && ctx.may("bank", "edit");
      const transactions = bank
        ? await ctx.prisma.bankTransaction.findMany({
            where: { ...ownTransactions(ctx), date: range, amount: { lt: 0 } },
            orderBy: { date: "desc" },
            take: MAX_CATEGORIZE,
            select: { id: true }
          })
        : [];
      const receipts = await ctx.prisma.receipt.findMany({
        // As in the app: a receipt attached to a charge is sorted as the charge.
        where: { userId: ctx.userId, createdAt: range, ...(bank ? { linkedTransaction: { is: null } } : {}) },
        orderBy: { createdAt: "desc" },
        take: MAX_CATEGORIZE - transactions.length,
        select: { id: true }
      });
      if (receipts.length + transactions.length === 0) return { updated: 0, note: "Nothing was saved or spent that month." };
      const result = await ctx.api("POST", "/budget/categorize", {
        month: month.value,
        receiptIds: receipts.map((row) => row.id),
        transactionIds: transactions.map((row) => row.id)
      });
      return { updated: result.updated, receipts: result.receipts, transactions: result.transactions };
    }
  )
];

const BANK = [
  tool("list_banks", "List linked banks", "bank", "view", READ_ONLY,
    "The banks the user linked, with how many accounts and transactions each has. Linking a new one has to be done in the app.",
    object(),
    async (_args, ctx) => ({
      banks: (await ctx.api("GET", "/plaid/connections")).map(({ id: bankId, institutionName, linkedAt, ...counts }) => ({
        bank_id: bankId,
        name: institutionName,
        ...counts,
        linked_at: linkedAt
      }))
    }),
    ADMIN
  ),
  tool("list_transactions", "List bank transactions", "bank", "view", READ_ONLY,
    "Imported bank transactions, newest first. Money out is negative. linked_receipt_id is the receipt attached to one.",
    object({
      ...dateProps,
      from: { type: "string", description: "Earliest date, YYYY-MM-DD." },
      search: { type: "string", description: "Part of the description, any case." },
      linked: { type: "boolean", description: "Only ones with (true) or without (false) a receipt." },
      limit: { type: "integer", minimum: 1, maximum: MAX_TRANSACTIONS, default: 50 },
      offset: { type: "integer", minimum: 0, default: 0 }
    }),
    async (args, ctx) => {
      const where = { ...ownTransactions(ctx) };
      const range = dateRange(args);
      if (range) where.date = range;
      const search = text(args.search, "search", { max: 100 });
      if (search) where.description = { contains: search, mode: "insensitive" };
      if (args.linked !== undefined) where.linkedReceiptId = bool(args.linked, "linked") ? { not: null } : null;
      const limit = integer(args.limit, "limit", { min: 1, max: MAX_TRANSACTIONS, fallback: 50 });
      const offset = integer(args.offset, "offset", { min: 0, max: 100_000, fallback: 0 });
      const [count, transactions] = await Promise.all([
        ctx.prisma.bankTransaction.count({ where }),
        ctx.prisma.bankTransaction.findMany({
          where,
          orderBy: [{ date: "desc" }, { id: "desc" }],
          skip: offset,
          take: limit,
          include: { account: { select: { name: true } } }
        })
      ]);
      return {
        total_matching: count,
        returned: transactions.length,
        ...(offset + transactions.length < count ? { next_offset: offset + transactions.length } : {}),
        transactions: transactions.map((txn) => ({
          transaction_id: txn.id,
          date: day(txn.date),
          description: txn.description,
          amount: Number(txn.amount),
          category: txn.budgetCategory ?? txn.category,
          is_food: txn.isFood,
          account: txn.account?.name ?? null,
          linked_receipt_id: txn.linkedReceiptId
        }))
      };
    },
    ADMIN
  ),
  tool("export_spending", "Export all spending", "bank", "view", READ_ONLY,
    "A link that downloads every transaction and receipt as a CSV. It only works for the user, in a browser where they are signed in to Receipt Ring, so give it to them to open.",
    object(),
    async (_args, ctx) => ({ url: `${ctx.origin}/api/spending/export` }),
    ADMIN
  ),
  tool("sync_bank", "Import new transactions", "bank", "edit", { ...CHANGES, ...OUTSIDE },
    "Import new transactions from every linked bank now. Says which banks need to be reconnected in the app.",
    object(),
    (_args, ctx) => ctx.api("POST", "/plaid/sync"),
    ADMIN
  ),
  tool("set_transaction_food", "Flag a transaction as food", "bank", "edit", CHANGES,
    "Say whether a whole bank transaction counts as food in the education expenses. For part of one, attach its receipt and flag the food items there.",
    object({ transaction_id: { type: "string" }, is_food: { type: "boolean" } }, ["transaction_id", "is_food"]),
    async (args, ctx) => {
      if (args.is_food === undefined) throw new ToolError("is_food is required.");
      const isFood = bool(args.is_food, "is_food");
      await ctx.api("PATCH", `/bank-transactions/${id(args.transaction_id, "transaction_id")}/food`, { isFood });
      return { updated: true, is_food: isFood };
    },
    ADMIN
  ),
  tool("link_receipt", "Attach a receipt to a transaction", "bank", "edit", CHANGES,
    "Attach a saved receipt to the bank transaction that paid for it, so the purchase is counted once. A receipt goes with one transaction: pass move to take it off the one it is on.",
    object({ receipt_id: receiptId, transaction_id: { type: "string" }, move: { type: "boolean", default: false } }, ["receipt_id", "transaction_id"]),
    async (args, ctx) => {
      const txn = await ctx.api("PATCH", `/receipts/${id(args.receipt_id, "receipt_id")}/link-transaction`, {
        bankTransactionId: id(args.transaction_id, "transaction_id"),
        move: bool(args.move, "move")
      });
      return { linked: true, transaction: { transaction_id: txn.id, date: txn.date, description: txn.description, amount: txn.amount } };
    },
    ADMIN
  ),
  tool("unlink_receipt", "Detach a receipt from its transaction", "bank", "edit", CHANGES,
    "Detach a receipt from its bank transaction. Both stay.",
    object({ receipt_id: receiptId }, ["receipt_id"]),
    async (args, ctx) => {
      await ctx.api("DELETE", `/receipts/${id(args.receipt_id, "receipt_id")}/link-transaction`);
      return { unlinked: true };
    },
    ADMIN
  ),
  tool("disconnect_bank", "Disconnect a bank", "bank", "full", DESTROYS,
    "Unlink a bank and delete every transaction imported from it, for good. Confirm the bank with the user first.",
    object({ bank_id: { type: "string", description: "From list_banks." } }, ["bank_id"]),
    async (args, ctx) => {
      await ctx.api("DELETE", `/plaid/connections/${id(args.bank_id, "bank_id")}`);
      return { disconnected: true };
    },
    ADMIN
  )
];

const ACCOUNT = [
  tool("get_account", "See the account", "account", "view", READ_ONLY,
    "The user's profile, how many places they are signed in, whether a Gemini key is set, how many receipts they have saved, and the assistants and apps connected to the account.",
    object(),
    async (_args, ctx) => {
      const user = await ctx.api("GET", "/auth/me");
      const sessions = await ctx.api("GET", "/auth/sessions");
      const gemini = await ctx.api("GET", "/gemini-config");
      const tokens = await ctx.api("GET", "/tokens");
      const apps = await ctx.api("GET", "/connected-apps");
      const saved = await ctx.prisma.receipt.count({ where: { userId: ctx.userId } });
      return {
        email: user.email,
        name: user.name,
        is_admin: user.isAdmin,
        receipts_saved: saved,
        receipt_limit: user.isAdmin ? null : maxReceiptsPerUser(),
        signed_in: sessions.sessions.map((session) => ({ since: session.signedInAt, expires_at: session.expiresAt })),
        gemini: { model: gemini.GEMINI_MODEL, has_own_key: gemini.hasUserKey, has_shared_key: gemini.hasServerKey },
        assistants: [
          ...apps.map((app) => ({ assistant_id: app.id, kind: "app", name: app.name, access: app.scopes, last_used_at: app.lastUsedAt })),
          ...tokens.map((token) => ({ assistant_id: token.id, kind: "token", name: token.name, access: token.scopes, last_used_at: token.lastUsedAt }))
        ]
      };
    }
  ),
  tool("update_profile", "Change the display name", "account", "edit", CHANGES,
    "Change the user's display name. Their email and password cannot be changed here.",
    object({ name: { type: ["string", "null"], description: "Up to 80 characters, or null to clear it." } }, ["name"]),
    async (args, ctx) => {
      if (args.name === undefined) throw new ToolError("name is required (null clears it).");
      const user = await ctx.api("PATCH", "/auth/profile", { name: text(args.name, "name", { max: 80 }) });
      return { updated: true, name: user.name };
    }
  ),
  tool("sign_out_everywhere", "Sign out every device", "account", "full", DESTROYS,
    "Sign the user out of Receipt Ring in every browser and device, including the one they may be using. Connected assistants stay connected. Confirm first.",
    object(),
    async (_args, ctx) => ({ signed_out: (await ctx.api("POST", "/auth/sessions/revoke-others")).revoked })
  ),
  tool("disconnect_assistant", "Disconnect an assistant", "account", "full", DESTROYS,
    "Revoke a personal access token or disconnect an app, by the assistant_id and kind from get_account. It may be this very connection, which then stops working. Confirm first.",
    object({ assistant_id: { type: "string" }, kind: { type: "string", enum: ["app", "token"] } }, ["assistant_id", "kind"]),
    async (args, ctx) => {
      const base = choice(args.kind, "kind", ["app", "token"]) === "app" ? "/connected-apps" : "/tokens";
      await ctx.api("DELETE", `${base}/${id(args.assistant_id, "assistant_id")}`);
      return { disconnected: true };
    }
  ),
  tool("remove_gemini_key", "Remove the Gemini key", "account", "full", DESTROYS,
    "Delete the user's own Gemini key. Without one, scanning and identifying items stop working unless the account may use the site's key. A new key has to be entered in Settings.",
    object(),
    async (_args, ctx) => {
      const { hasServerKey } = await ctx.api("DELETE", "/gemini-key");
      return { removed: true, can_use_the_sites_key: hasServerKey };
    }
  )
];

const ADMIN_TOOLS = [
  tool("admin_overview", "Site overview", "admin", "view", READ_ONLY,
    "Usage across the whole site: accounts, receipts, spend, storage, limits, and the last twelve months.",
    object(),
    (_args, ctx) => ctx.api("GET", "/admin/overview"),
    ADMIN
  ),
  tool("admin_list_accounts", "List accounts", "admin", "view", READ_ONLY,
    "Every account on the site with its usage, optionally only those whose email or name contains something.",
    object({ search: { type: "string" } }),
    async (args, ctx) => {
      const search = text(args.search, "search", { max: 100 })?.toLowerCase();
      const { users } = await ctx.api("GET", "/admin/users");
      return { accounts: users.filter((user) => !search || `${user.email} ${user.name ?? ""}`.toLowerCase().includes(search)).map(account) };
    },
    ADMIN
  ),
  tool("admin_get_account", "See one account", "admin", "view", READ_ONLY,
    "One account's usage, its receipts by month, and the store, date and total of its latest receipts.",
    object({ account_id: { type: "string" } }, ["account_id"]),
    async (args, ctx) => account(await ctx.api("GET", `/admin/users/${id(args.account_id, "account_id")}`)),
    ADMIN
  ),
  tool("admin_sign_out_account", "Sign an account out", "admin", "full", DESTROYS,
    "Sign someone else's account out everywhere and disconnect every assistant it has. Confirm the account with the user first.",
    object({ account_id: { type: "string" } }, ["account_id"]),
    async (args, ctx) => ({ sessions_ended: (await ctx.api("POST", `/admin/users/${id(args.account_id, "account_id")}/sign-out`)).revoked }),
    ADMIN
  )
];

export const CONTROL_TOOLS = [...RECEIPTS, ...PEOPLE, ...SHARING, ...ITEMS, ...EXPENSES, ...BUDGET, ...BANK, ...ACCOUNT, ...ADMIN_TOOLS];
