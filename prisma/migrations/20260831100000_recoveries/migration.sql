-- CreateEnum
CREATE TYPE "RecoveryStatus" AS ENUM ('open', 'settled');

-- CreateTable
CREATE TABLE "recoveries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "movement_id" UUID NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "currency" "Currency" NOT NULL,
    "status" "RecoveryStatus" NOT NULL DEFAULT 'open',
    "settlement_movement_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settled_at" TIMESTAMPTZ,

    CONSTRAINT "recoveries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "recoveries_user_status_idx" ON "recoveries"("user_id", "status");
CREATE INDEX "recoveries_movement_idx" ON "recoveries"("movement_id");
CREATE INDEX "recoveries_settlement_movement_idx" ON "recoveries"("settlement_movement_id");

-- AddForeignKey
ALTER TABLE "recoveries" ADD CONSTRAINT "recoveries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recoveries" ADD CONSTRAINT "recoveries_movement_id_fkey" FOREIGN KEY ("movement_id") REFERENCES "movements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recoveries" ADD CONSTRAINT "recoveries_settlement_movement_id_fkey" FOREIGN KEY ("settlement_movement_id") REFERENCES "movements"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill open recoveries for existing shared movements if any
INSERT INTO "recoveries" ("id", "user_id", "movement_id", "amount", "currency", "status", "created_at")
SELECT
    gen_random_uuid(),
    "user_id",
    "id",
    "a_recuperar",
    COALESCE("currency_from", "currency_to"),
    'open',
    "created_at"
FROM "movements"
WHERE "shared_with" IS NOT NULL AND "a_recuperar" > 0;
