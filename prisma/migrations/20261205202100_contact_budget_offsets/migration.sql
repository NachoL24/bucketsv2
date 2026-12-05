CREATE TABLE "contact_budget_offsets" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "contact_id" UUID NOT NULL,
  "currency" "Currency" NOT NULL,
  "amount" DECIMAL(18,4) NOT NULL CHECK ("amount" > 0),
  "payable_movement_ids" UUID[] NOT NULL CHECK (cardinality("payable_movement_ids") BETWEEN 1 AND 30),
  "preview_token" VARCHAR(64) NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "cancelled_at" TIMESTAMPTZ,
  CONSTRAINT "contact_budget_offsets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "contact_budget_offsets_contact_fkey" FOREIGN KEY ("contact_id", "user_id")
    REFERENCES "contacts"("id", "user_id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "contact_budget_offsets_user_token_key" ON "contact_budget_offsets"("user_id","preview_token");
CREATE UNIQUE INDEX "contact_budget_offsets_one_active" ON "contact_budget_offsets"("user_id","contact_id","currency") WHERE "cancelled_at" IS NULL;
CREATE INDEX "contact_budget_offsets_user_cancelled_idx" ON "contact_budget_offsets"("user_id","cancelled_at");
