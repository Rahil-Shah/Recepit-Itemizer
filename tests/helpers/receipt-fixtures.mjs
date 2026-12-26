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
