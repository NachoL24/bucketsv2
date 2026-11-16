ALTER TABLE "installment_series"
  ADD COLUMN "source_movement_id" UUID,
  ADD COLUMN "deferral_movement_id" UUID,
  ADD COLUMN "conversion_key" UUID,
  ADD COLUMN "conversion_request" JSONB;

CREATE UNIQUE INDEX "installment_series_source_movement_id_key" ON "installment_series"("source_movement_id");
CREATE UNIQUE INDEX "installment_series_deferral_movement_id_key" ON "installment_series"("deferral_movement_id");
CREATE UNIQUE INDEX "installment_series_source_movement_id_user_id_key" ON "installment_series"("source_movement_id", "user_id");
CREATE UNIQUE INDEX "installment_series_deferral_movement_id_user_id_key" ON "installment_series"("deferral_movement_id", "user_id");
CREATE UNIQUE INDEX "installment_series_user_id_conversion_key_key" ON "installment_series"("user_id", "conversion_key");

ALTER TABLE "installment_series"
  ADD CONSTRAINT "installment_series_source_movement_id_user_id_fkey" FOREIGN KEY ("source_movement_id", "user_id") REFERENCES "movements"("id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "installment_series_deferral_movement_id_user_id_fkey" FOREIGN KEY ("deferral_movement_id", "user_id") REFERENCES "movements"("id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "installment_conversion_complete" CHECK (
    (source_movement_id IS NULL AND deferral_movement_id IS NULL AND conversion_key IS NULL AND conversion_request IS NULL)
    OR (source_movement_id IS NOT NULL AND deferral_movement_id IS NOT NULL AND conversion_key IS NOT NULL AND conversion_request IS NOT NULL AND source_movement_id <> deferral_movement_id AND first_number = 1 AND count >= 2)
  );
