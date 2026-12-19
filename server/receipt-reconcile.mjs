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

/**
 * What the API answers with, in dollars. `price` is as printed and `discount`
 * comes off it; money off the whole order is an item with a negative price.
 *
 * @typedef {object} Receipt
 * @property {string | null} storeName
 * @property {number | null} subtotal
 * @property {number} tax
 * @property {number | null} total
 * @property {ReceiptItem[]} items
 * @property {ReceiptCheck} check
 *
 * @typedef {{ name: string, itemCode: string | null, price: number, discount: number, lowConfidence: boolean }} ReceiptItem
 *
 * @typedef {object} ReceiptCheck
 * @property {"balanced" | "mismatch" | "unverified" | "total-only"} status
 * @property {number | null} printedTotal
 * @property {number} itemsTotal
 * @property {number} difference Items minus receipt.
 * @property {number} [reads] How many times the photo was read.
 */

/**
 * A printed line, checked and in cents.
 *
 * @typedef {object} Row
 * @property {RowKind} kind
 * @property {string} name
 * @property {string | null} itemCode
 * @property {string | null} reference The code of the item a discount names.
 * @property {number} cents
 * @property {boolean} minus
 * @property {boolean} wholeOrder
 * @property {number | null} extended What its quantity detail works out to.
 * @property {boolean} lowConfidence
 * @property {Sign} sign Set once the row's reading is settled.
 * @property {number} charged Likewise: the cents it counts for.
 *
 * @typedef {"item" | "discount" | "note" | "void" | "fee"} RowKind
 * @typedef {-1 | 0 | 1} Sign
 * @typedef {{ sign: Sign, cost: number, cents: number }} RowReading
 * @typedef {{ readings: RowReading[], rows: Row[] }} Group
 * @typedef {{ cents: number, cost: number, picks: RowReading[] }} Combination
 * @typedef {{ lines: number, tax: number, total: number, cost: number }} Target
 * @typedef {{ subtotal: number | null, taxes: number[], total: number | null, tip: number, amountPaid: number | null }} Figures
 */

/**
 * What a printed line can be. The model picks one; it is a hint, not a verdict.
 *
 * @type {RowKind[]}
 */
export const ROW_KINDS = ["item", "discount", "note", "void", "fee"];

// Readings: how many times a line's amount counts toward the total.
/** @type {Sign} */
const ADD = 1;
/** @type {Sign} */
const SKIP = 0;
/** @type {Sign} */
const SUBTRACT = -1;

// Lines are weighed in groups ("every YOUR SAVINGS line"), since a store means
// the same thing by the same words each time. Past this many groups they are
// pooled by kind, which keeps the search under 3^MAX_GROUPS combinations.
const MAX_GROUPS = 9;

// Grocery PLUs are four digits, five with an organic prefix; SKUs and UPCs run
// to fourteen. Shorter runs are quantities or line numbers, and anything that
// is not digits is the model filling in a field it had nothing for.
const ITEM_CODE_RE = /^\d{4,20}$/;

// "/ 1937492": Costco's way of saying which item a discount belongs to.
const ITEM_REFERENCE_RE = /\/\s*(\d{3,20})\b/;

// Wording that is never a product on its own but that a model sometimes files
// as one. It only makes other readings possible; the arithmetic still has to
// agree, so a can of "OFF Deep Woods" stays an item.
const SAVINGS_WORDS_RE =
  /\b(savings?|saved|coupons?|e-?cpn|cpns?|discount|instant|rebate|promo(tion)?|bogo|buy \d+ get|\d+ ?% ?off|\$\d+ off|off|reward|regular price|reg(ular)?\.? price|was \$?\d|member price|comp(ed)?)\b/i;

// "** VOIDED ENTRY **", printed over the line it cancels, or in front of it.
const VOID_RE = /^\W*void(ed)?\b/i;

/**
 * An amount as printed, in cents, with whether it carried a minus sign.
 *
 * Receipts put the sign before the number, after it ("6.00-E", with a tax
 * flag behind), or use brackets, and only the last two digits are reliably
 * cents. Returns null for text with no amount in it.
 *
 * @param {unknown} value
 * @returns {{ cents: number, minus: boolean } | null}
 */
export function parsePrintedAmount(value) {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    return { cents: Math.round(Math.abs(value) * 100), minus: value < 0 };
  }
  const text = String(value ?? "").replace(/[−–—]/g, "-");
  // The number may start with its point: tax under a dollar
  // is often printed ".91", which is not 91 dollars.
  const match = /[.,]?\d[\d.,\s]*/.exec(text);
  if (!match) return null;
  const digits = match[0].replace(/\s/g, "").replace(/[.,]+$/, "");
  const decimals = /[.,](\d{1,2})$/.exec(digits);
  const whole = (decimals ? digits.slice(0, decimals.index) : digits).replace(/[.,]/g, "");
  const cents = Number(whole || "0") * 100 + (decimals ? Number(decimals[1].padEnd(2, "0")) : 0);
  if (!Number.isSafeInteger(cents)) return null;
  const before = text.slice(0, match.index);
  const after = text.slice(match.index + match[0].length);
  const minus = /-\s*\$?\s*$/.test(before) || /^\s*-/.test(after) || (/\(\s*\$?\s*$/.test(before) && /^\s*\)/.test(after));
  return { cents, minus };
}

/** @param {unknown} value */
function amountCents(value) {
  const parsed = parsePrintedAmount(value);
  return parsed ? (parsed.minus ? -parsed.cents : parsed.cents) : null;
}

/** @param {number} cents */
const fromCents = (cents) => cents / 100;

/** @param {unknown} value */
export function normalizeItemCode(value) {
  const code = typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
  return ITEM_CODE_RE.test(code) ? code : null;
}

// "2 @ $1.99 ea", "0.91 (0.92) lb @ 1.19 /lb", "1 @ 3/4.00": how a line's price
// was arrived at, which the model sometimes leaves in the name.
const QUANTITY_DETAIL_RE =
  /\d[\d.]*\s*(?:\(\s*\d[\d.]*\s*\))?\s*(?:lbs?|kg|oz|g|ea|ct)?\s*@\s*\$?\d[\d.]*(?:\s*\/\s*\$?\d[\d.]*)?(?:\s*\/?\s*(?:lbs?|kg|oz|g|ea|each)\b)?/gi;

/**
 * What a quantity detail says the line should cost: "3 @ $2.99" is 8.97. Null
 * when there is none, or it is a bundle price ("1 @ 4/5.00") that does not
 * multiply out.
 *
 * @param {unknown} detail
 */
function extendedCents(detail) {
  const match = /(\d+(?:\.\d+)?)\s*(?:\([^)]*\))?\s*[a-z]*\s*(?:@|x)\s*\$?\s*(\d*\.\d{2})(?!\d)/i.exec(String(detail ?? ""));
  return match ? Math.round(Number(match[1]) * Number(match[2]) * 100) : null;
}

/**
 * A label with the item code, flag asterisks and stray separators taken off.
 *
 * @param {unknown} text
 * @param {string | null} itemCode
 */
function cleanName(text, itemCode) {
  let name = String(text ?? "").replace(/\*+/g, " ").replace(QUANTITY_DETAIL_RE, " ");
  if (itemCode) name = name.replace(itemCode, " ");
  return name
    .replace(/\s+/g, " ")
    .replace(/^[\s:/|-]+|[\s:/|-]+$/g, "")
    .slice(0, 120);
}

/**
 * Whether an item was already rung up at this price or more.
 *
 * @param {Row[]} rows
 * @param {{ itemCode: string | null, name: string, cents: number }} line
 */
function isRepeat(rows, { itemCode, name, cents }) {
  return rows.some((row) => row.kind === "item" && !row.minus && row.cents >= cents && (itemCode ? row.itemCode === itemCode : row.name === name));
}

/**
 * The model's rows, checked and in cents. A row with no amount counts for nothing.
 *
 * @param {Reading["rows"]} rows
 */
function readRows(rows) {
  if (!Array.isArray(rows)) return [];
  /** @type {Row[]} */
  const read = [];
  let underVoid = false;
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const text = String(row.text ?? "");
    /** @type {boolean} */
    const cancels = underVoid || VOID_RE.test(text);
    underVoid = false;
    const itemCode = normalizeItemCode(row.itemCode);
    let amount = parsePrintedAmount(row.amount);
    if (!amount && row.kind === "void") {
      // A void printed without an amount: if it takes anything off, it is the
      // price of the line it repeats.
      const voided = read.findLast((other) => other.kind === "item" && (itemCode ? other.itemCode === itemCode : other.name === cleanName(text, null)));
      if (voided) amount = { cents: voided.cents, minus: false };
    }
    if (!amount) {
      underVoid = cancels;
      continue;
    }
    const reference = ITEM_REFERENCE_RE.exec(text)?.[1] ?? null;
    const name = cleanName(text, itemCode);
    let kind = ROW_KINDS.find((known) => known === row.kind) ?? "item";
    // A line that names nothing but another item's code is that item's
    // discount, whatever it was filed as.
    if (reference && !/[a-z]{2}/i.test(name)) kind = "discount";
    // The same product again with a minus sign takes back one already rung up,
    // and so does any minus the receipt itself calls a void.
    if (amount.minus && (cancels || (kind === "item" && isRepeat(read, { itemCode, name, cents: amount.cents })))) kind = "void";
    read.push({
      kind,
      name: /[a-z0-9]/i.test(name) && !/^\d+$/.test(name) ? name : "",
      itemCode,
      reference,
      cents: amount.cents,
      minus: amount.minus,
      wholeOrder: row.appliesTo === "order",
      extended: kind === "item" && !amount.minus ? extendedCents(row.quantity ?? text) : null,
      lowConfidence: Boolean(row.lowConfidence),
      sign: SKIP,
      charged: 0
    });
  }
  return read;
}

/**
 * The readings a line could have, as [sign, cost]. The cost is how surprising
 * that reading would be, so that of two combinations that both reach the
 * total, the ordinary one is taken.
 *
 * @param {Row} row
 * @returns {[Sign, number][]}
 */
function signsOf(row) {
  switch (row.kind) {
    case "discount":
      // A printed minus is the store saying it took the money off. Without
      // one, the line may equally be a note about a price already reduced.
      return row.minus
        ? [[SUBTRACT, 0], [SKIP, 3]]
        : [[SUBTRACT, 1], [SKIP, 1.5]];
    case "note":
      return row.minus
        ? [[SUBTRACT, 1], [SKIP, 1]]
        : [[SKIP, 0], [SUBTRACT, 3]];
    case "void":
      return row.minus
        ? [[SUBTRACT, 0], [SKIP, 1]]
        : [[SKIP, 0], [SUBTRACT, 1.5]];
    case "fee":
      return row.minus ? [[SUBTRACT, 0]] : [[ADD, 0], [SKIP, 3]];
    default:
      if (row.minus) return [[SUBTRACT, 0], [SKIP, 3]];
      return SAVINGS_WORDS_RE.test(row.name)
        ? [[ADD, 0], [SKIP, 1], [SUBTRACT, 1]]
        : [[ADD, 0]];
  }
}

// Weighed goods are rounded by the scale, so a cent or two is not a misread.
const ROUNDING_CENTS = 2;

/**
 * signsOf, plus the price "3 @ 2.99" works out to when the amount disagrees.
 *
 * @param {Row} row
 */
function readingsOf(row) {
  /** @type {RowReading[]} */
  const readings = signsOf(row).map(([sign, cost]) => ({ sign, cost, cents: row.cents }));
  if (row.extended !== null && Math.abs(row.extended - row.cents) > ROUNDING_CENTS) {
    readings.push({ sign: ADD, cost: 2, cents: row.extended });
  }
  return readings;
}

/**
 * @param {Row} row
 * @param {number} index
 * @param {boolean} pooled
 */
function groupKey(row, index, pooled) {
  // A price in doubt is that line's own affair, not its neighbours'.
  if (row.extended !== null && row.kind === "item") return `line ${index}`;
  const base = `${row.kind}|${row.minus}`;
  if (pooled) return base;
  const words = row.reference ? "#" : row.name.toLowerCase().replace(/[\d.,$%]+/g, "").replace(/\s+/g, " ").trim();
  return `${base}|${words}`;
}

/**
 * Lines with more than one reading, gathered by wording, plus the fixed sum.
 *
 * @param {Row[]} rows
 */
function groupRows(rows) {
  /** @param {boolean} pooled */
  const build = (pooled) => {
    /** @type {Map<string, Group>} */
    const groups = new Map();
    let fixed = 0;
    rows.forEach((row, index) => {
      const readings = readingsOf(row);
      if (readings.length === 1) {
        apply(row, readings[0]);
        fixed += readings[0].sign * readings[0].cents;
        return;
      }
      const key = groupKey(row, index, pooled);
      const group = groups.get(key);
      if (!group) {
        groups.set(key, { readings, rows: [row] });
        return;
      }
      group.rows.push(row);
      group.readings = group.readings.map((reading) => ({ ...reading, cents: reading.cents + row.cents }));
    });
    return { fixed, groups: [...groups.values()] };
  };
  const detailed = build(false);
  return detailed.groups.length > MAX_GROUPS ? build(true) : detailed;
}

/**
 * Settles a line on one reading.
 *
 * @param {Row} row
 * @param {{ sign: Sign, cents: number }} reading
 */
function apply(row, { sign, cents }) {
  row.sign = sign;
  row.charged = cents;
}

/**
 * Every way to read the ambiguous groups, cheapest first.
 *
 * @param {{ fixed: number, groups: Group[] }} grouped
 */
function combinations({ fixed, groups }) {
  /** @type {Combination[]} */
  let combos = [{ cents: fixed, cost: 0, picks: [] }];
  // Far more ambiguity than any receipt has: the likeliest readings only.
  const usable = groups.length > MAX_GROUPS + 3 ? groups.map((group) => ({ readings: group.readings.slice(0, 1) })) : groups;
  for (const group of usable) {
    combos = combos.flatMap((combo) =>
      group.readings.map((reading) => ({
        cents: combo.cents + reading.sign * reading.cents,
        cost: combo.cost + reading.cost,
        picks: [...combo.picks, reading]
      }))
    );
  }
  return combos.sort((a, b) => a.cost - b.cost);
}

/**
 * What the lines may add up to: the printed total less the tax, for each way
 * of reading those two. Tax lines are normally summed, but a receipt that
 * repeats its tax in the footer gets it listed twice, and one whose prices
 * already include tax should have none added.
 *
 * @param {Figures} figures
 * @returns {Target[]}
 */
function targets(figures) {
  const { subtotal, taxes, total, tip, amountPaid } = figures;
  const sum = taxes.reduce((all, tax) => all + tax, 0);
  /** @type {[number, number][]} */
  const taxReadings = [[sum, 0]];
  if (taxes.length > 1) taxReadings.push([Math.max(...taxes), 1]);
  if (sum !== 0) taxReadings.push([0, 4]);

  // The amount paid is past the tip, so it is the fuller figure when both are
  // printed; it is also what a gift card leaves behind, so it has to add up.
  /** @type {[number, number][]} */
  const totals = [];
  if (total !== null) totals.push([total, amountPaid !== null && amountPaid !== total ? 0.5 : 0]);
  if (amountPaid !== null && amountPaid !== total) totals.push([amountPaid, 0]);
  // A total printed before the tip, with nothing printed after it.
  if (total !== null && tip > 0 && total + tip !== amountPaid) totals.push([total + tip, 0.5]);

  if (totals.length === 0) {
    return subtotal === null ? [] : [{ lines: subtotal, tax: sum, total: subtotal + sum, cost: 0 }];
  }
  return totals.flatMap(([printed, totalCost]) =>
    taxReadings.map(([tax, taxCost]) => ({ lines: printed - tax, tax, total: printed, cost: totalCost + taxCost }))
  );
}

/** @param {Target[]} wanted */
const cheapest = (wanted) => wanted.toSorted((a, b) => a.cost - b.cost).at(0) ?? null;

/**
 * Puts each subtracted discount on the item it belongs to: the one it names
 * by code, or the one printed right above it. One that fits neither (money
 * off the whole order, a comped side dish) stays a line of its own, always
 * with a name.
 *
 * @param {Row[]} rows
 * @returns {ReceiptItem[]}
 */
function buildItems(rows) {
  /** @typedef {ReceiptItem & { voided?: boolean }} Building In cents. */
  /** @type {Building[]} */
  const items = [];
  /** @param {Building} item */
  const remaining = (item) => item.price - item.discount;
  /** @type {Building | undefined} */
  let above;

  for (const row of rows) {
    if (row.sign === SKIP) continue;

    if (row.sign === SUBTRACT && row.kind !== "item" && row.kind !== "fee") {
      /** @param {Building | null | undefined} item */
      const fits = (item) => item && remaining(item) >= row.charged;
      const code = row.reference ?? (row.kind === "void" ? row.itemCode : null);
      /** @param {Building} item */
      const isNamed = (item) => (code ? item.itemCode === code : row.kind === "void" && row.name !== "" && item.name === row.name);
      let owner =
        items.findLast((item) => isNamed(item) && item.discount === 0 && fits(item)) ?? items.findLast((item) => isNamed(item) && fits(item));
      // Taking off exactly what the line above cost is a comped dish or a free
      // item, even when it was read as being about the whole order.
      if (!owner && above && fits(above) && (!row.wholeOrder || remaining(above) === row.charged)) owner = above;
      if (owner) {
        owner.discount += row.charged;
        if (row.kind === "void") owner.voided = remaining(owner) === 0;
        continue;
      }
      items.push({ name: row.name || "Discount", itemCode: null, price: -row.charged, discount: 0, lowConfidence: row.lowConfidence });
      above = undefined;
      continue;
    }

    const item = {
      name: row.name || (row.kind === "fee" ? "Fee" : "Unnamed item"),
      itemCode: row.itemCode,
      price: row.sign * row.charged,
      discount: 0,
      lowConfidence: row.lowConfidence || !row.name
    };
    items.push(item);
    above = row.kind === "item" && row.sign === ADD ? item : undefined;
  }

  // Lines that cost nothing (a free side, a modifier, a voided pair) have
  // nothing to split.
  return items
    .filter((item) => item.price !== 0 && !item.voided)
    .map(({ name, itemCode, price, discount, lowConfidence }) => ({
      name,
      itemCode,
      price: fromCents(price),
      discount: fromCents(discount),
      lowConfidence
    }));
}

/**
 * @param {Reading | null | undefined} reading
 * @returns {Figures}
 */
function readFigures(reading) {
  const taxes = Array.isArray(reading?.taxes) ? reading.taxes : [];
  return {
    subtotal: amountCents(reading?.subtotal),
    taxes: taxes.map(amountCents).filter((tax) => tax !== null).filter((tax) => tax !== 0),
    total: amountCents(reading?.total),
    tip: Math.max(0, amountCents(reading?.tip) ?? 0),
    amountPaid: amountCents(reading?.amountPaid)
  };
}

/**
 * A line the receipt does not print as one.
 *
 * @param {RowKind} kind
 * @param {string} name
 * @param {number} cents
 * @returns {Row}
 */
function plainRow(kind, name, cents) {
  return { kind, name, itemCode: null, reference: null, cents, minus: false, wholeOrder: true, extended: null, lowConfidence: false, sign: ADD, charged: cents };
}

/**
 * One line standing in for the items of a receipt that prints none.
 *
 * @param {Figures} figures
 * @param {Target[]} wanted
 */
function totalOnlyRow(figures, wanted) {
  const { tip } = figures;
  const target =
    wanted.find((candidate) => candidate.lines - tip === figures.subtotal) ?? cheapest(wanted);
  const cents = target ? target.lines - tip : 0;
  return cents > 0 ? plainRow("item", "Purchase", cents) : null;
}

/**
 * A reading of a receipt, worked out into items.
 *
 * check.status says how far to trust it:
 *   "balanced"    the items and tax come to the printed total exactly
 *   "mismatch"    they do not; check.difference is items minus receipt
 *   "unverified"  no total was printed, so there was nothing to check against
 *   "total-only"  no items were printed (a card slip, an order summary), so the
 *                 whole purchase is one line
 *
 * @param {Reading | null | undefined} reading
 * @returns {Receipt}
 */
export function reconcileReceipt(reading) {
  const rows = readRows(reading?.rows);
  const figures = readFigures(reading);
  const wanted = targets(figures);
  const totalOnly = rows.length === 0 ? totalOnlyRow(figures, wanted) : null;
  if (totalOnly) rows.push(totalOnly);
  // The tip has a field of its own, so it cannot be forgotten as a row.
  if (figures.tip > 0 && !rows.some((row) => row.kind === "fee" && row.cents === figures.tip)) {
    rows.push(plainRow("fee", "Tip", figures.tip));
  }
  const grouped = groupRows(rows);
  const combos = combinations(grouped);

  /** @type {{ combo: Combination, target: Target, cost: number } | null} */
  let best = null;
  for (const target of wanted) {
    // Sorted by cost, so the first hit is this target's best.
    const combo = combos.find((candidate) => candidate.cents === target.lines);
    if (combo && (!best || combo.cost + target.cost < best.cost)) {
      best = { combo, target, cost: combo.cost + target.cost };
    }
  }

  const combo = best?.combo ?? combos[0];
  // With no match, measure against the ordinary reading of the figures, not
  // whichever happens to be nearest: the size of the gap is a clue (see
  // suspectLines in receipt-reader.mjs), and only the honest one is useful.
  const target =
    best?.target ?? cheapest(wanted);
  grouped.groups.forEach((group, index) => {
    const pick = combo.picks[index];
    for (const row of group.rows) apply(row, { sign: pick.sign, cents: group.rows.length === 1 ? pick.cents : row.cents });
  });

  const tax = target?.tax ?? figures.taxes.reduce((all, value) => all + value, 0);
  const difference = target ? combo.cents - target.lines : 0;
  return {
    storeName: typeof reading?.storeName === "string" && reading.storeName.trim() ? reading.storeName.trim().slice(0, 200) : null,
    subtotal: figures.subtotal === null ? null : fromCents(figures.subtotal),
    tax: fromCents(tax),
    total: target ? fromCents(target.total) : null,
    items: buildItems(rows),
    check: {
      status: totalOnly && best ? "total-only" : best ? "balanced" : target ? "mismatch" : "unverified",
      printedTotal: target ? fromCents(target.total) : null,
      itemsTotal: fromCents(combo.cents + tax),
      difference: fromCents(difference)
    }
  };
}
