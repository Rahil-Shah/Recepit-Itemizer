// @ts-check
// POST /api/gemini/parse: a receipt photo in, checked items out.
//
// The reading itself is server/receipt-reader.mjs and the arithmetic is
// server/receipt-reconcile.mjs. This is what joins them to Gemini and to HTTP.

import {
  callGemini,
  describeUpstreamError,
  escalationGeminiModel,
  extractResponseText,
  isValidModelName,
  parseJsonFromReply,
  resolveApiKeyOrRespond,
  serverGeminiModel
} from "./gemini.mjs";
import { NotAReceiptError, UnreadableReceiptError, readReceipt } from "./receipt-reader.mjs";
import { NOT_A_RECEIPT_CODE, issuePhotoPass } from "./receipt-photo.mjs";

// Formats Gemini accepts for inline image data. An open /^image\// test let
// "image/" plus arbitrary trailing text through to Google verbatim.
const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);
// Roughly 8 MB of base64, comfortably inside the route's 16 MB body cap. The
// body limit alone let a caller park a 16 MB buffer per in-flight request.
const MAX_IMAGE_BASE64_LENGTH = 8 * 1024 * 1024;
// The longest receipts come to about 5,000 tokens. A model stuck repeating a
// line would otherwise go on until it timed out.
const MAX_OUTPUT_TOKENS = 16_384;

/** A model call that gave nothing usable. `retryable` when another try might. */
export class ModelCallError extends Error {
  /**
   * @param {string} message
   * @param {{ status: number, retryable: boolean }} details `status` is what this API should answer with.
   */
  constructor(message, { status, retryable }) {
    super(message);
    this.name = "ModelCallError";
    this.status = status;
    this.retryable = retryable;
  }
}

/** @param {number} status */
const isTransient = (status) => status === 408 || status === 429 || status >= 500;

/**
 * The `ask` that readReceipt works through, for one photo.
 *
 * @param {{ apiKey: string, model: string, mimeType: string, data: string }} photo
 * @returns {import("./receipt-reader.mjs").Ask}
 */
export function askGemini({ apiKey, model, mimeType, data }) {
  return async ({ prompt, schema, temperature, escalate, timeoutMs }) => {
    /** @param {string} chosen */
    const call = (chosen) =>
      callGemini({
        apiKey,
        model: chosen,
        parts: [{ text: prompt }, { inlineData: { mimeType, data } }],
        generationConfig: {
          temperature,
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          responseMimeType: "application/json",
          responseSchema: schema
        },
        timeoutMs
      });

    let upstream;
    try {
      const second = escalationGeminiModel();
      upstream = await call(escalate ? second : model);
      // Not every key can use every model.
      if (escalate && second !== model && (upstream.status === 404 || upstream.status === 403)) {
        upstream = await call(model);
      }
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      if (name === "TimeoutError" || name === "AbortError") {
        throw new ModelCallError("The receipt parser took too long. Try again.", { status: 504, retryable: true });
      }
      throw new ModelCallError(`Could not reach the receipt parser: ${error instanceof Error ? error.message : error}`, {
        status: 502,
        retryable: true
      });
    }

    if (!upstream.ok) {
      console.error("Gemini upstream error:", upstream.status, upstream.text.slice(0, 300));
      throw new ModelCallError(`Receipt parsing failed: ${describeUpstreamError(upstream)}`, {
        status: upstream.status === 400 ? 400 : 502,
        retryable: isTransient(upstream.status)
      });
    }

    try {
      return parseJsonFromReply(extractResponseText(upstream.text));
    } catch {
      throw new ModelCallError("The receipt parser gave an answer that could not be read. Try again.", { status: 502, retryable: true });
    }
  };
}
