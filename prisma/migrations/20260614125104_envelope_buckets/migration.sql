-- Modelo de fondeo (presupuesto por sobres). Ver design 2026-06-14.

-- Bucket: deja de depender de tipos; el presupuesto pasa a ser meta opcional.
-- El CHECK referencia type/monthly_budget; lo dropeamos antes de tocar columnas.
ALTER TABLE "buckets" DROP CONSTRAINT IF EXISTS "bucket_type_fields";
-- Preservamos el presupuesto: monthly_budget -> monthly_target (no drop+add).
ALTER TABLE "buckets" RENAME COLUMN "monthly_budget" TO "monthly_target";
ALTER TABLE "buckets" DROP COLUMN "rollover";
ALTER TABLE "buckets" DROP COLUMN "type";

DROP TYPE "BucketType";
DROP TYPE "RolloverMode";

-- bucket_periods: el arrastre (carried_in) y el cierre se derivan al leer, no se almacenan.
ALTER TABLE "bucket_periods" DROP COLUMN "carried_in";
ALTER TABLE "bucket_periods" DROP COLUMN "closed_at";
