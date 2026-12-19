// @ts-check
// Turns a receipt's printed lines into items whose prices add up to its total.
//
// The model is only asked what the paper says, line by line (see
// server/receipt-reader.mjs). What a discount line *means* is decided here,
// because it cannot be decided by looking at the line. Two stores print the
// same thing and mean opposites:
//
//   Costco    ALANI W BREW   22.59         Fry's    OSCM BACON     4.99
//             / 1937492       6.00-                 YOUR SAVINGS   4.00
//   the can cost 16.59                     the bacon cost 4.99, not 0.99
//
// The receipt itself settles it. It prints a total, and only one reading of
// its discount lines adds up to it. So each ambiguous line is given the few
// readings it could have, and the likeliest combination that lands on the
// printed total, to the cent, wins. When none does, the lines were misread,
// and the caller is told by how much so it can look again.
//
// Pure: no network, no clock, integer cents throughout.

/**
 * A receipt as the model transcribed it: every amount is the text on the paper.
 * It comes from a model, so nothing in it is certain to be there.
 *
 * @typedef {object} Reading
 * @property {boolean} [isReceipt]
 * @property {string} [documentType]
 * @property {string | null} [storeName]
 * @property {ReadingRow[]} [rows]
 * @property {Printed} [subtotal]
 * @property {Printed[]} [taxes]
 * @property {Printed} [total]
 * @property {Printed} [tip]
 * @property {Printed} [amountPaid]
 *
 * @typedef {object} ReadingRow
 * @property {string | number | null} [itemCode]
 * @property {string} [text]
 * @property {string | null} [quantity]
 * @property {string | null} [crossedOut]
 * @property {Printed} [amount]
 * @property {string} [kind]
 * @property {string} [appliesTo]
 * @property {boolean} [lowConfidence]
 *
 * @typedef {string | number | null | undefined} Printed
 */
