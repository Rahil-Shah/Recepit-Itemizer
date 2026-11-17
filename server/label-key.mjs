// The key a confirmed item name is filed under, worked out on the server.
//
// A port of LabelNormalizerService.keyFor and ItemAliasStoreService's code and
// store keys (src/services/) for the MCP tool that saves a name. The browser
// looks names up by these exact strings, so a key made here has to match the
// one it would make; tests/label-key.test.mjs runs both and compares.

const SIZE = /^(\d+(?:\.\d+)?)\s*(z|oz|ozs|g|kg|mg|l|ml|lt|ltr|lb|lbs|ct|pk|pc|pcs|pack|qt|gal|ea)$/i;
const UNIT = /^(z|oz|ozs|g|kg|mg|l|ml|lt|ltr|lb|lbs|ct|pk|pc|pcs|pack|qt|gal|ea)$/i;
const QUANTITY = /^(?:x\s*(\d+)|(\d+)\s*x|(\d+)\s*@)$/i;
const CODE = /^\d{4,}$/;

/** "GV SHRD MOZZ 8Z" → "gv shrd mozz". */
export function labelKey(label) {
  const tokens = label
    .replace(/[()[\]{},;:!?"']/g, " ")
    .replace(/\.(?=\s|$)/g, " ")
    .replace(/([A-Za-z])(\d+(?:\.\d+)?(?:z|oz|g|kg|ml|l|lb|ct|pk)\b)/gi, "$1 $2")
    .split(/\s+/)
    .map((token) => token.replace(/^[-*#@/]+|[-*#@/]+$/g, ""))
    .filter(Boolean);

  const words = [];
  for (let index = 0; index < tokens.length; index += 1) {
    let token = tokens[index];
    // "8 OZ" is one size, not a number and a word.
    if (/^\d+(?:\.\d+)?$/.test(token) && UNIT.test(tokens[index + 1] ?? "")) {
      token += tokens[index + 1];
      index += 1;
    }
    if (!SIZE.test(token) && !QUANTITY.test(token) && !CODE.test(token)) words.push(token.toLowerCase());
  }
  return words.join(" ");
}

export const codeKey = (itemCode) => `code:${itemCode.replace(/^0+(?=\d)/, "")}`;
export const storeKey = (storeName) => storeName.trim().toLowerCase().replace(/\s+/g, " ");
