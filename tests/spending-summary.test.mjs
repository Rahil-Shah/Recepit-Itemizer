// server/spending-summary.mjs is a port of the Budget tab's aggregator. Both
// are run on the same purchases here, so the two cannot drift apart.
import test from "node:test";
import assert from "node:assert/strict";
import { summarizeSpending } from "../server/spending-summary.mjs";
import { loadReceiptRing, plain } from "./helpers/load-bundle.mjs";

const { ReceiptRing } = loadReceiptRing();

function both(receipts, transactions) {
  const aggregator = new ReceiptRing.Services.SpendingAggregatorService(ReceiptRing.Config.CATEGORIES);
  const browser = aggregator.aggregate(
    receipts.map(({ month, amount, ...receipt }) => ({ ...receipt, createdAt: `${month}-15`, total: amount })),
    transactions.map(({ month, ...txn }) => ({ ...txn, date: `${month}-15` }))
  );
  const cents = (value) => Math.round(value * 100) / 100;
  return {
    server: summarizeSpending(receipts, transactions),
    browser: plain(browser).map(({ month, total, categories }) => ({
      month,
      total: cents(total),
      categories: categories.map(({ category, amount }) => ({ category, amount: cents(amount) }))
    }))
  };
}

test("months, totals and categories match the Budget tab's", () => {
  const categories = [
    "Dining", "restaurants", "bar", "coffee", "grocery", "Supermarket", "fuel", "gas", "travel", "Transportation", "Entertainment",
    "healthcare", "medical", "utilities", "home", "shopping", "clothing", "general", "FOOD_AND_DRINK", " Dining ", null, ""
  ];
  const receipts = categories.map((category, index) => ({ id: `r${index}`, month: index % 2 ? "2026-09" : "2026-10", category, budgetCategory: null, amount: 10 + index * 1.01 }));
  receipts.push(
    { id: "chosen", month: "2026-10", category: "travel", budgetCategory: "Travel", amount: 300.1 },
    { id: "attached", month: "2026-10", category: "Dining", budgetCategory: null, amount: 999 },
    { id: "free", month: "2026-08", category: "Dining", budgetCategory: null, amount: 0 }
  );
  const transactions = [
    { month: "2026-10", category: "restaurants", budgetCategory: null, amount: -999, linkedReceiptId: "attached" },
    { month: "2026-11", category: "GENERAL", budgetCategory: "Subscriptions", amount: -0.1, linkedReceiptId: null },
    { month: "2026-11", category: "GENERAL", budgetCategory: "Subscriptions", amount: -0.2, linkedReceiptId: null },
    { month: "2026-11", category: "income", budgetCategory: null, amount: 5000, linkedReceiptId: null }
  ];
  const { server, browser } = both(receipts, transactions);
  assert.deepEqual(server, browser);
  assert.deepEqual(server[0], { month: "2026-11", total: 0.3, categories: [{ category: "Subscriptions", amount: 0.3 }] });
  assert.deepEqual(summarizeSpending([], []), []);
});
