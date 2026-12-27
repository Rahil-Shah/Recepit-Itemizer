// @ts-check
// Whether a photo may be saved with a receipt: only when it shows one.
//
// Reading a receipt already answers that, so a successful read hands back a
// photo pass, and a save that carries it goes straight through. A photo that
// arrives without one (attached to a bank transaction, sent by an API client
// or an assistant, or saved after a read that failed) gets a quick look of its
// own first.
//
// The pass vouches for the account, not for the exact image: the browser reads
// a 2400px copy and saves a 1600px one, so the bytes never match. All that a
// forged pairing would gain someone is an odd picture on their own receipt.

import crypto from "node:crypto";
import { callGemini, escalationGeminiModel, extractResponseText, parseJsonFromReply, resolveApiKey, serverGeminiModel } from "./gemini.mjs";
import { IS_RECEIPT_RULES } from "./receipt-reader.mjs";

export const NOT_A_RECEIPT_CODE = "not_a_receipt";
export const NOT_A_RECEIPT_MESSAGE = "This photo doesn't look like a receipt, so it can't be saved.";

// Splitting a long receipt between people can wait until after dinner.
const PASS_TTL_MS = 24 * 60 * 60 * 1000;
// Someone is waiting on the Save button, for two of these at worst.
const CHECK_TIMEOUT_MS = 12_000;

/**
 * @param {string} userId
 * @param {string} expires
 */
function signature(userId, expires) {
  return crypto
    .createHmac("sha256", process.env.AUTH_SESSION_SECRET ?? "")
    .update(["receipt-photo", userId, expires].join("\n"))
    .digest("base64url");
}

/**
 * Proof, for the next day, that this account just had a receipt photo read.
 *
 * @param {string} userId
 */
export function issuePhotoPass(userId, now = Date.now()) {
  const expires = String(now + PASS_TTL_MS);
  return `${expires}.${signature(userId, expires)}`;
}

/**
 * @param {unknown} pass
 * @param {string} userId
 */
export function isPhotoPassValid(pass, userId, now = Date.now()) {
  const match = /^(\d{1,16})\.([\w-]{43})$/.exec(typeof pass === "string" ? pass : "");
  if (!match || Number(match[1]) < now) return false;
  return crypto.timingSafeEqual(Buffer.from(match[2]), Buffer.from(signature(userId, match[1])));
}

const CHECK_PROMPT = `Look at this photo and decide isReceipt. ${IS_RECEIPT_RULES}

documentType: a few words on what the photo shows.

Answer with one JSON object: {"documentType": "store receipt", "isReceipt": true}`;

const CHECK_SCHEMA = {
  type: "OBJECT",
  properties: { documentType: { type: "STRING" }, isReceipt: { type: "BOOLEAN" } },
  required: ["documentType", "isReceipt"],
  propertyOrdering: ["documentType", "isReceipt"]
};

/**
 * One model's answer. Throws when it gives none.
 *
 * @param {string} apiKey
 * @param {string} model
 * @param {{ mimeType: string, data: string }} photo
 * @returns {Promise<boolean>}
 */
async function askShowsReceipt(apiKey, model, photo) {
  const upstream = await callGemini({
    apiKey,
    model,
    parts: [{ text: CHECK_PROMPT }, { inlineData: photo }],
    generationConfig: { temperature: 0, maxOutputTokens: 1024, responseMimeType: "application/json", responseSchema: CHECK_SCHEMA },
    timeoutMs: CHECK_TIMEOUT_MS
  });
  if (!upstream.ok) throw new Error(`status ${upstream.status}`);
  const answer = parseJsonFromReply(extractResponseText(upstream.text));
  if (typeof answer?.isReceipt !== "boolean") throw new Error("no answer in the reply");
  return answer.isReceipt;
}

/**
 * Asks whether a photo shows a receipt. Null when there is no telling: no key
 * to ask with, or no answer from either model. One being busy is common, and
 * must not be a way past the check.
 *
 * @param {any} prisma
 * @param {string} userId
 * @param {{ mimeType: string, data: string }} photo
 * @returns {Promise<boolean | null>}
 */
async function showsReceipt(prisma, userId, photo) {
  /** @type {string | null | undefined} */
  let apiKey;
  try {
    apiKey = await resolveApiKey(prisma, userId);
  } catch (error) {
    console.error("Could not check a receipt photo:", error instanceof Error ? error.message : error);
  }
  if (!apiKey) return null;

  for (const model of new Set([serverGeminiModel(), escalationGeminiModel()])) {
    try {
      return await askShowsReceipt(apiKey, model, photo);
    } catch (error) {
      console.error(`Could not check a receipt photo with ${model}:`, error instanceof Error ? error.message : error);
    }
  }
  return null;
}

/**
 * Whether this photo may be saved. Only a clear "that is not a receipt" is
 * refused: when the check cannot run, the person's receipt is worth more than
 * the certainty, and an account with no Gemini key can still keep photos.
 *
 * @param {any} prisma
 * @param {{ userId: string, photo: { mimeType: string, data: string } | null, pass?: unknown }} request
 */
export async function mayKeepPhoto(prisma, { userId, photo, pass }) {
  if (!photo || isPhotoPassValid(pass, userId)) return true;
  return (await showsReceipt(prisma, userId, photo)) !== false;
}
