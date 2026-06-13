-- CreateEnum
CREATE TYPE "MovementType" AS ENUM ('income', 'expense', 'transfer', 'exchange', 'bucket_transfer', 'credit_expense', 'credit_payment');

-- CreateTable
CREATE TABLE "movements" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "type" "MovementType" NOT NULL,
    "occurred_at" TIMESTAMPTZ NOT NULL,
    "description" TEXT,
    "account_from_id" UUID,
    "account_to_id" UUID,
    "amount_from" DECIMAL(18,4),
    "amount_to" DECIMAL(18,4),
    "currency_from" "Currency",
    "currency_to" "Currency",
    "fx_rate" DECIMAL(18,8),
    "bucket_id" UUID,
    "bucket_from_id" UUID,
    "bucket_to_id" UUID,
    "bucket_delta" DECIMAL(18,4),
    "source" TEXT NOT NULL DEFAULT 'web',
    "notes" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "movements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "movements_user_occurred_idx" ON "movements"("user_id", "occurred_at" DESC);

-- CreateIndex
CREATE INDEX "movements_account_from_idx" ON "movements"("account_from_id");

-- CreateIndex
CREATE INDEX "movements_account_to_idx" ON "movements"("account_to_id");

-- CreateIndex
CREATE INDEX "movements_bucket_idx" ON "movements"("bucket_id");

-- AddForeignKey
ALTER TABLE "movements" ADD CONSTRAINT "movements_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movements" ADD CONSTRAINT "movements_account_from_id_fkey" FOREIGN KEY ("account_from_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movements" ADD CONSTRAINT "movements_account_to_id_fkey" FOREIGN KEY ("account_to_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movements" ADD CONSTRAINT "movements_bucket_id_fkey" FOREIGN KEY ("bucket_id") REFERENCES "buckets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movements" ADD CONSTRAINT "movements_bucket_from_id_fkey" FOREIGN KEY ("bucket_from_id") REFERENCES "buckets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movements" ADD CONSTRAINT "movements_bucket_to_id_fkey" FOREIGN KEY ("bucket_to_id") REFERENCES "buckets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
