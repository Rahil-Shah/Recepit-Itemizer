// Every MCP tool, and the one place that decides whether a connection may use
// one. Three things have to agree, on every call:
//
//   1. the connection's scope: what the owner approved when connecting it
//      (server/api-tokens.mjs);
//   2. the account's permissions: what its owner lets assistants do now, area
//      by area (server/assistant-permissions.mjs);
//   3. for the bank and the admin tools, that the account is an admin's.
//
// tools/list leaves out what would be refused, but a client may hold an old
// list, so a refusal also says why and where the owner can change it.

import { CONTROL_TOOLS, ToolContent } from "./mcp-control-tools.mjs";
import { RECEIPT_TOOLS } from "./mcp-tools.mjs";
import { SCOPE_WRITE } from "./api-tokens.mjs";
import { areaLabel, levelLabel, permits } from "./assistant-permissions.mjs";
import { dispatch } from "./internal-request.mjs";
import { ToolError, isPlainObject } from "./mcp-args.mjs";

export const TOOLS = [...RECEIPT_TOOLS, ...CONTROL_TOOLS];
const TOOLS_BY_NAME = new Map(TOOLS.map((tool) => [tool.name, tool]));
const CONNECTIONS = "Settings → Claude & AI assistants";
const PERMISSIONS = "Settings → Assistant permissions";

/**
 * What a tool runs with: the account it acts for, and the ways it may act.
 * `app` is the Express app whose routes ctx.api runs.
 */
export function createToolContext({ app, prisma, origin, userId, userEmail, isAdmin, scopes, permissions }) {
  const may = (area, level) => permits(permissions, area, level);

  async function run(method, path, body, { isAdmin: asAdmin = isAdmin } = {}) {
    const response = await dispatch(app, { method, path: `/api${path}`, body, caller: { userId, userEmail, isAdmin: asAdmin } });
    if (response.status < 400) return response;
    let message;
    try {
      message = JSON.parse(response.body.toString("utf8")).error;
    } catch {
      // Not the API's own answer.
    }
    throw new ToolError(message || "Receipt Ring could not do that.");
  }

  return {
    prisma,
    origin,
    userId,
    isAdmin,
    scopes,
    permissions,
    may,
    /** Refuse unless the owner lets assistants go this far in an area. */
    need(area, level, why) {
      if (!may(area, level)) throw new ToolError(refusal(permissions, area, why));
    },
    /** Run one of the app's own routes as this account; its JSON, or a ToolError. */
    async api(method, path, body, options) {
      const response = await run(method, path, body, options);
      return response.body.length === 0 ? null : JSON.parse(response.body.toString("utf8"));
    },
    /** The same for a route that answers with a file. */
    file: (path) => run("GET", path)
  };
}

function refusal(permissions, area, why = "Not allowed") {
  return `${why}: the account owner has set "${areaLabel(area)}" to "${levelLabel(permissions[area])}" for assistants. They can change it in Receipt Ring under ${PERMISSIONS}.`;
}

/** Why this connection may not use a tool, or null when it may. */
function refuse(tool, ctx) {
  if (tool.adminOnly && !ctx.isAdmin) return "This is only available to admin accounts.";
  if (!ctx.scopes.has(tool.scope)) {
    return ctx.scopes.has(SCOPE_WRITE)
      ? `This connection was only approved for reading and correcting receipts. To allow more, disconnect it in Receipt Ring under ${CONNECTIONS}, then connect it again.`
      : `This connection can only read receipts. To allow more, disconnect it in Receipt Ring under ${CONNECTIONS}, then connect it again with more access.`;
  }
  return ctx.may(tool.area, tool.level) ? null : refusal(ctx.permissions, tool.area);
}

/** The tools this connection may call, as tools/list describes them. */
export function listTools(ctx) {
  return TOOLS.filter((tool) => refuse(tool, ctx) === null).map((tool) => ({
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: tool.inputSchema,
    annotations: { title: tool.title, ...tool.annotations }
  }));
}

export function findTool(name) {
  return typeof name === "string" ? TOOLS_BY_NAME.get(name) ?? null : null;
}

/**
 * Run a tool. Returns { content } (MCP content blocks) or { error }, where an
 * error is a message the assistant may see; anything unexpected is logged and
 * reported vaguely.
 */
export async function runTool(tool, args, ctx) {
  if (args !== undefined && !isPlainObject(args)) return { error: "arguments must be an object." };
  const refused = refuse(tool, ctx);
  if (refused) return { error: refused };
  try {
    const result = await tool.run(args ?? {}, ctx);
    return { content: result instanceof ToolContent ? result.content : [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  } catch (error) {
    if (error instanceof ToolError) return { error: error.message };
    console.error(`MCP tool ${tool.name} failed:`, error);
    return { error: "Receipt Ring could not finish that. Try again in a moment." };
  }
}
