ALTER TABLE "installment_series"
  ADD COLUMN "reservation_currency" "Currency",
  ADD COLUMN "reservation_request_id" UUID,
  ADD COLUMN "reservation_request" JSONB,
  ADD CONSTRAINT "installment_series_reservation_check" CHECK (
    ("reservation_currency" IS NULL AND "reservation_request_id" IS NULL AND "reservation_request" IS NULL)
    OR ("reservation_currency" IS NOT NULL AND "reservation_request_id" IS NOT NULL
      AND "reservation_request" IS NOT NULL AND "source_movement_id" IS NULL)
  );
CREATE UNIQUE INDEX "installment_series_user_id_reservation_request_id_key"
  ON "installment_series" ("user_id", "reservation_request_id");
ALTER TABLE "installments"
  ADD COLUMN "reserved_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
  ADD CONSTRAINT "installment_reserved_amount_check" CHECK ("reserved_amount" >= 0);
