// Receipt photos and proofs of payment, as they arrive: a base64 data: URL.
//
// Shared by the receipt and rent routes (server/app.mjs) and the MCP tools, so
// what may be stored is decided in one place.

// The browser downscales before sending (see ReceiptImageService), so anything
// beyond ~8mb of base64 (~6mb of image) is well past a legible receipt photo
// and gets rejected rather than stored.
export const MAX_IMAGE_CHARS = 8 * 1024 * 1024;
const IMAGE_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);
const IMAGE_DATA_URL_RE = /^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/;

/**
 * Splits a data: URL into the pieces the columns hold, or returns null when it
 * isn't an image data URL this server is willing to store.
 */
export function parseImageDataUrl(value) {
  const match = IMAGE_DATA_URL_RE.exec(value);
  if (!match) return null;
  const [, mimeType, data] = match;
  if (!IMAGE_MIME_TYPES.has(mimeType) || data.length === 0) return null;
  return { mimeType, data };
}
