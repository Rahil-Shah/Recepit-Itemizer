// Checking the arguments of an MCP tool call, field by field.
//
// Shared by the receipt tools (server/mcp-tools.mjs) and the tools that run
// the rest of the app (server/mcp-control-tools.mjs). A bad argument comes back
// as a ToolError the model can read and correct, not as a protocol error.

import { parseMonthParam } from "./month.mjs";

/** A problem with the call that the assistant can fix, shown to it as-is. */
export class ToolError extends Error {}

// Same ceilings as the REST API (server/app.mjs).
export const MAX_TEXT = 200;
export const MAX_AMOUNT = 1e8;

export const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
export const toNumber = (value) => (value === null || value === undefined ? null : Number(value));
export const toCents = (value) => Math.round(Number(value) * 100);
export const fromCents = (cents) => cents / 100;
export const day = (date) => date.toISOString().slice(0, 10);

export function checkKeys(object, allowed, where) {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) {
      throw new ToolError(`Unknown argument "${key}"${where ? ` in ${where}` : ""}. Allowed: ${allowed.join(", ")}.`);
    }
  }
}

export function text(value, name, { required = false, max = MAX_TEXT } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new ToolError(`${name} is required.`);
    return null;
  }
  if (typeof value !== "string") throw new ToolError(`${name} must be a string.`);
  // toWellFormed: a lone surrogate would make Postgres refuse the row.
  const cleaned = value.toWellFormed().replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) {
    if (required) throw new ToolError(`${name} must not be empty.`);
    return null;
  }
  if (cleaned.length > max) throw new ToolError(`${name} must be at most ${max} characters.`);
  return cleaned;
}

export function amount(value, name, { required = false } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new ToolError(`${name} is required.`);
    return null;
  }
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) >= MAX_AMOUNT) {
    throw new ToolError(`${name} must be a number (dollars and cents, e.g. 3.49).`);
  }
  return Math.round(value * 100) / 100;
}

export function integer(value, name, { min, max, fallback }) {
  if (value === undefined || value === null) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ToolError(`${name} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

export function bool(value, name, fallback = false) {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "boolean") throw new ToolError(`${name} must be true or false.`);
  return value;
}

export function list(value, name, { required = false, max }) {
  if (value === undefined || value === null) {
    if (required) throw new ToolError(`${name} is required.`);
    return [];
  }
  if (!Array.isArray(value)) throw new ToolError(`${name} must be a list.`);
  if (required && value.length === 0) throw new ToolError(`${name} must not be empty.`);
  if (value.length > max) throw new ToolError(`${name} can hold at most ${max} entries.`);
  return value;
}

export function id(value, name) {
  if (typeof value !== "string" || !/^[\w-]{1,64}$/.test(value)) throw new ToolError(`${name} must be an id from Receipt Ring.`);
  return value;
}

/** "2026-03-01" as the start (or, with endOfDay, the end) of that UTC day. */
export function dateArg(value, name, { endOfDay = false } = {}) {
  if (value === undefined || value === null) return null;
  const match = typeof value === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  const date = match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) : null;
  if (!date || day(date) !== value) throw new ToolError(`${name} must be a date written YYYY-MM-DD.`);
  return endOfDay ? new Date(date.getTime() + 24 * 60 * 60 * 1000 - 1) : date;
}

export function dateRange(args) {
  const from = dateArg(args.from, "from");
  const to = dateArg(args.to, "to", { endOfDay: true });
  if (from && to && from > to) throw new ToolError("from must be on or before to.");
  if (!from && !to) return undefined;
  return { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) };
}

/** "2026-03" as { year, month, value }, or null when it was not given. */
export function monthArg(value, name, { required = false } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new ToolError(`${name} is required (YYYY-MM).`);
    return null;
  }
  const parsed = typeof value === "string" ? parseMonthParam(value) : null;
  if (!parsed || parsed.year < 2000 || parsed.year > 2100) throw new ToolError(`${name} must be a month written YYYY-MM.`);
  return { ...parsed, value };
}

/** One of a fixed set of words. */
export function choice(value, name, options, fallback) {
  if (value === undefined || value === null) {
    if (fallback === undefined) throw new ToolError(`${name} is required: one of ${options.join(", ")}.`);
    return fallback;
  }
  if (!options.includes(value)) throw new ToolError(`${name} must be one of ${options.join(", ")}.`);
  return value;
}
