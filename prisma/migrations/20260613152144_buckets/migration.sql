-- CreateEnum
CREATE TYPE "BucketType" AS ENUM ('monthly', 'goal', 'reserve');

-- CreateEnum
CREATE TYPE "RolloverMode" AS ENUM ('rollover', 'reset');

-- CreateTable
CREATE TABLE "buckets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "type" "BucketType" NOT NULL,
    "currency" "Currency" NOT NULL,
    "monthly_budget" DECIMAL(18,4),
    "rollover" "RolloverMode" NOT NULL DEFAULT 'rollover',
    "goal_target" DECIMAL(18,4),
    "goal_deadline" DATE,
    "icon" TEXT,
    "color" TEXT,
    "archived_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "buckets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bucket_periods" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "bucket_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "allocated" DECIMAL(18,4) NOT NULL,
    "carried_in" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "closed_at" TIMESTAMPTZ,

    CONSTRAINT "bucket_periods_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "buckets_user_idx" ON "buckets"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "bucket_periods_bucket_id_period_start_key" ON "bucket_periods"("bucket_id", "period_start");

-- AddForeignKey
ALTER TABLE "buckets" ADD CONSTRAINT "buckets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bucket_periods" ADD CONSTRAINT "bucket_periods_bucket_id_fkey" FOREIGN KEY ("bucket_id") REFERENCES "buckets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CHECK manual (Prisma no expresa CHECK constraints en el schema, §2.3):
-- cada tipo de bucket exige sus campos. monthly requiere monthly_budget; goal y
-- reserve no fuerzan target (goal sin target = fondo abierto).
ALTER TABLE "buckets" ADD CONSTRAINT "bucket_type_fields" CHECK (
  (type = 'monthly' AND monthly_budget IS NOT NULL)
  OR type = 'goal'
  OR type = 'reserve'
);
