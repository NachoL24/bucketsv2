ALTER TABLE "recoveries"
  ADD COLUMN "confirmed_amount" DECIMAL(18,4),
  ADD COLUMN "confirmed_against_amount" DECIMAL(18,4),
  ADD COLUMN "confirmed_received_by" DATE,
  ADD CONSTRAINT "recoveries_confirmation_consistent_check" CHECK (
    ("confirmed_amount" IS NULL AND "confirmed_against_amount" IS NULL AND "confirmed_received_by" IS NULL)
    OR ("confirmed_amount" IS NOT NULL AND "confirmed_against_amount" IS NOT NULL AND "confirmed_received_by" IS NOT NULL
      AND "confirmed_amount" > 0 AND "confirmed_against_amount" >= "confirmed_amount")
  );

CREATE INDEX "recoveries_saved_confirmation_idx" ON "recoveries" ("user_id", "confirmed_received_by", "id")
  WHERE "confirmed_amount" IS NOT NULL;
