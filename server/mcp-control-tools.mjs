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

import { SCOPE_FULL } from "./api-tokens.mjs";
import { checkKeys, day, id } from "./mcp-args.mjs";
import { loadReceipt } from "./mcp-tools.mjs";

const CHANGES = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const DESTROYS = { ...CHANGES, destructiveHint: true };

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

const RECEIPTS = [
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

export const CONTROL_TOOLS = [...RECEIPTS];
