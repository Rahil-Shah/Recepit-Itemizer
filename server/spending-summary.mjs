// Spending by month and category, worked out on the server.
//
// A port of SpendingAggregatorService (src/services/spending-aggregator.service.ts)
// for callers that never load the browser bundle -- the MCP tool that answers
// "what did I spend in October". It must give the same figures as the Budget
// tab's ring, and tests/spending-summary.test.mjs runs both and compares.
//
// Pure: no Prisma, no Express.

const CATEGORY_ALIASES = {
  dining: "Dining",
  restaurants: "Dining",
  bar: "Dining",
  coffee: "Dining",
  groceries: "Groceries",
  grocery: "Groceries",
  supermarket: "Groceries",
  transport: "Transport",
  transportation: "Transport",
  fuel: "Transport",
  gas: "Transport",
  travel: "Transport",
  entertainment: "Entertainment",
  health: "Health",
  healthcare: "Health",
  medical: "Health",
  home: "Home",
  utilities: "Home",
  shopping: "Personal",
  clothing: "Personal",
  personal: "Personal",
  general: "Other"
};

function normalizeCategory(raw) {
  if (!raw) return "Other";
  const key = raw.trim().toLowerCase();
  if (Object.hasOwn(CATEGORY_ALIASES, key)) return CATEGORY_ALIASES[key];
  // Bank codes like TRANSFER_OUT read as "Transfer out", as in the Budget tab.
  const words = key.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const toCents = (value) => Math.round(Number(value) * 100);

/**
 * `receipts` are [{ id, month, category, budgetCategory, amount }], where the
 * amount is the owner's own share. `transactions` are [{ month, category,
 * budgetCategory, amount, linkedReceiptId }] with money out negative. A receipt
 * attached to one of the transactions is the same purchase and is not counted
 * twice. Months come back newest first.
 */
export function summarizeSpending(receipts, transactions) {
  const months = new Map();
  const add = (month, category, budgetCategory, cents) => {
    if (cents <= 0) return;
    const name = budgetCategory || normalizeCategory(category);
    const bucket = months.get(month) ?? new Map();
    bucket.set(name, (bucket.get(name) ?? 0) + cents);
    months.set(month, bucket);
  };

  const attached = new Set(transactions.map((txn) => txn.linkedReceiptId).filter(Boolean));
  for (const receipt of receipts) {
    if (!attached.has(receipt.id)) add(receipt.month, receipt.category, receipt.budgetCategory, toCents(receipt.amount));
  }
  for (const txn of transactions) add(txn.month, txn.category, txn.budgetCategory, -toCents(txn.amount));

  return [...months]
    .map(([month, bucket]) => ({
      month,
      total: [...bucket.values()].reduce((sum, cents) => sum + cents, 0) / 100,
      categories: [...bucket].map(([category, cents]) => ({ category, amount: cents / 100 })).sort((a, b) => b.amount - a.amount)
    }))
    .sort((a, b) => (a.month < b.month ? 1 : -1));
}
