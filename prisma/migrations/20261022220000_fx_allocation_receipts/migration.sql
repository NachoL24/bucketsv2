-- Budget-only FX receipts. Cash legs and existing historical allocations are unchanged.
CREATE TABLE "fx_allocations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "exchange_id" UUID NOT NULL REFERENCES "movements"("id") ON DELETE RESTRICT,
  "request_id" UUID NOT NULL,
  "signature" TEXT NOT NULL,
  "movement_ids" UUID[] NOT NULL,
  "reversal_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reversed_at" TIMESTAMPTZ,
  CONSTRAINT "fx_allocations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "fx_allocations_user_id_request_id_key" ON "fx_allocations"("user_id", "request_id");
CREATE INDEX "fx_allocations_exchange_id_idx" ON "fx_allocations"("exchange_id");
