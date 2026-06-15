/*
  Warnings:

  - A unique constraint covering the columns `[bucket_id,period_start,source_currency]` on the table `bucket_periods` will be added. If there are existing duplicate values, this will fail.

*/
-- DropIndex
DROP INDEX "bucket_periods_bucket_id_period_start_key";

-- AlterTable
ALTER TABLE "bucket_periods" ADD COLUMN     "indicative_rate" DECIMAL(18,8),
ADD COLUMN     "source_currency" "Currency" NOT NULL DEFAULT 'ARS';

-- CreateIndex
CREATE UNIQUE INDEX "bucket_periods_bucket_id_period_start_source_currency_key" ON "bucket_periods"("bucket_id", "period_start", "source_currency");

-- Backfill: las filas existentes son firmes en la moneda de su bucket.
UPDATE "bucket_periods" bp
SET "source_currency" = b."currency"
FROM "buckets" b
WHERE bp."bucket_id" = b."id";
