// The example receipts in tests/receipts, and what "read correctly" means.
//
// Each folder is one photo:
//   photo.jpg      what goes in
//   expected.json  what has to come out, copied off the photo by hand
//   replies.json   what the model answered when it was last asked, for the
//                  tests that run without it
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "receipts");

export function receiptFixtures() {
  return fs
    .readdirSync(DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => {
      const file = (part) => path.join(DIR, name, part);
      return {
        name,
        photo: fs.readFileSync(file("photo.jpg")),
        expected: JSON.parse(fs.readFileSync(file("expected.json"), "utf8")),
        replies: () => JSON.parse(fs.readFileSync(file("replies.json"), "utf8"))
      };
    });
}

const cents = (amount) => Math.round(Number(amount) * 100);
const letters = (text) => String(text ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

function editDistance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

/**
 * Whether two labels are the same line. Thermal print is easily misread by a
 * letter or two ("CNIO" for "ONIO"), which nobody splitting a bill minds; a
 * name on the wrong price is what this has to catch.
 */
export function isSameLabel(a, b) {
  const [one, two] = [letters(a), letters(b)];
  if (one.length > 3 && two.length > 3 && (one.includes(two) || two.includes(one))) return true;
  return editDistance(one, two) <= Math.max(2, Math.floor(Math.max(one.length, two.length) * 0.35));
}
