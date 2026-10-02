-- CreateEnum
CREATE TYPE "ReconciliationStatus" AS ENUM ('open', 'resolved');

-- CreateTable
CREATE TABLE "account_reconciliations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "observed_balance" DECIMAL(18,4) NOT NULL,
    "computed_balance" DECIMAL(18,4) NOT NULL,
    "difference" DECIMAL(18,4) NOT NULL,
    "status" "ReconciliationStatus" NOT NULL DEFAULT 'open',
    "resolution_movement_id" UUID,
    "notes" TEXT,
    "observed_at" TIMESTAMPTZ NOT NULL,
    "resolved_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "account_reconciliations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "account_reconciliations_user_status_idx"
  ON "account_reconciliations"("user_id", "status");
CREATE INDEX "account_reconciliations_account_observed_idx"
  ON "account_reconciliations"("account_id", "observed_at" DESC);

ALTER TABLE "account_reconciliations"
  ADD CONSTRAINT "account_reconciliations_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "account_reconciliations"
  ADD CONSTRAINT "account_reconciliations_account_id_fkey"
  FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
