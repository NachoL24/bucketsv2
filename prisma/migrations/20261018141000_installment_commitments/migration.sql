-- CreateTable
CREATE TABLE "installment_series" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "card_id" UUID NOT NULL,
    "bucket_id" UUID NOT NULL,
    "currency" "Currency" NOT NULL,
    "description" TEXT NOT NULL,
    "total" DECIMAL(18,4) NOT NULL,
    "count" INTEGER NOT NULL,
    "first_number" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "installment_series_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "installments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "series_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "due_date" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'planned',
    "movement_id" UUID,

    CONSTRAINT "installments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "installment_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "series_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "detail" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "installment_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "installment_series_user_id_idx" ON "installment_series"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "installment_series_id_user_id_key" ON "installment_series"("id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "installments_movement_id_key" ON "installments"("movement_id");

-- CreateIndex
CREATE INDEX "installments_user_id_due_date_idx" ON "installments"("user_id", "due_date");

-- CreateIndex
CREATE UNIQUE INDEX "installments_movement_id_user_id_key" ON "installments"("movement_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "installments_series_id_number_key" ON "installments"("series_id", "number");

-- AddForeignKey
ALTER TABLE "installment_series" ADD CONSTRAINT "installment_series_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "installment_series" ADD CONSTRAINT "installment_series_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "installment_series" ADD CONSTRAINT "installment_series_bucket_id_fkey" FOREIGN KEY ("bucket_id") REFERENCES "buckets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "installments" ADD CONSTRAINT "installments_series_id_user_id_fkey" FOREIGN KEY ("series_id", "user_id") REFERENCES "installment_series"("id", "user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "installments" ADD CONSTRAINT "installments_movement_id_user_id_fkey" FOREIGN KEY ("movement_id", "user_id") REFERENCES "movements"("id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "installment_events" ADD CONSTRAINT "installment_events_series_id_fkey" FOREIGN KEY ("series_id") REFERENCES "installment_series"("id") ON DELETE CASCADE ON UPDATE CASCADE;

