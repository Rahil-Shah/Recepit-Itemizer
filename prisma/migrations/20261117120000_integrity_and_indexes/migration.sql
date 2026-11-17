-- Data integrity and index housekeeping. Nothing here removes user data.

-- 1. A rent entry backed by a bank transaction now really refers to it.
--    The column had no foreign key, so unlinking a bank (or Plaid removing a
--    transaction) left the entry pointing at a row that no longer existed.
--    Entries already in that state keep everything but the dead reference.
UPDATE "rent_entries" SET "bankTransactionId" = NULL
WHERE "bankTransactionId" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "bank_transactions" t WHERE t."id" = "rent_entries"."bankTransactionId");

ALTER TABLE "rent_entries" ADD CONSTRAINT "rent_entries_bankTransactionId_fkey"
  FOREIGN KEY ("bankTransactionId") REFERENCES "bank_transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 2. A split by percentage keeps four decimals (33.3333%), not two. Amounts
--    are unaffected: widening the scale changes no stored value.
ALTER TABLE "line_assignments" ALTER COLUMN "value" SET DATA TYPE DECIMAL(12,4);

-- 3. Indexes the queries actually use.
CREATE INDEX "receipts_userId_createdAt_idx" ON "receipts"("userId", "createdAt");
CREATE INDEX "bank_transactions_accountId_date_idx" ON "bank_transactions"("accountId", "date");
CREATE INDEX "sessions_expiresAt_idx" ON "sessions"("expiresAt");

-- 4. Indexes that only repeat the leading columns of another index on the
--    same table, and so cost a write each without serving any read.
DROP INDEX IF EXISTS "receipts_userId_idx";
DROP INDEX IF EXISTS "bank_transactions_accountId_idx";
DROP INDEX IF EXISTS "bank_connections_userId_idx";
DROP INDEX IF EXISTS "receipt_lines_receiptId_idx";
DROP INDEX IF EXISTS "item_aliases_userId_idx";
DROP INDEX IF EXISTS "account_people_userId_idx";
DROP INDEX IF EXISTS "people_receiptId_idx";
DROP INDEX IF EXISTS "line_assignments_lineId_idx";
DROP INDEX IF EXISTS "rent_entries_userId_year_month_idx";
