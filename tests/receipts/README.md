# Example receipts

Each folder is one photo and what should come out of it.

| File | |
| --- | --- |
| `photo.jpg` | What goes in |
| `expected.json` | The lines, tax and total, copied off the photo by hand. `isReceipt: false` for photos that must be refused |
| `replies.json` | What the model answered when it was last asked, for the tests that run without it |

They are used by `tests/receipt-fixtures.test.mjs` (part of `npm test`) and by
`tests/e2e/receipts.e2e.mjs` (`npm run test:e2e`).

`costco-discount-lines` and `frys-savings-already-in-price` are real photos. The rest were
drawn for the tests, with made-up shops.

## Adding one

This repository is public. Before a real receipt goes in, crop it to the lines and the total,
and cover the member or loyalty number, card digits, approval codes, barcode, cashier's name,
the store's address and phone number, and the date and time.

Type `expected.json` from the paper, not from what the app says: the test refuses an answer
whose lines and tax do not come to its total.
