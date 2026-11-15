-- What AI assistants may do on this account, per area of the app, as
-- { "receipts": "view", ... }. Null, and any area left out, means everything.
ALTER TABLE "users" ADD COLUMN "assistantPermissions" JSONB;
