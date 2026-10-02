-- Hito 2: reglas recurrentes e instancias idempotentes de recordatorios.
CREATE TYPE "RecurrentFrequency" AS ENUM ('monthly', 'weekly');
CREATE TYPE "ReminderStatus" AS ENUM ('pending', 'confirmed', 'skipped');

CREATE TABLE "recurrent_rules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "frequency" "RecurrentFrequency" NOT NULL,
    "day_of_month" SMALLINT,
    "day_of_week" SMALLINT,
    "amount_expected" DECIMAL(18,4) NOT NULL,
    "currency" "Currency" NOT NULL,
    "account_id" UUID NOT NULL,
    "bucket_id" UUID NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "next_run_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "recurrent_rules_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "recurrent_rules_frequency_schedule_check" CHECK (
        ("frequency" = 'monthly' AND "day_of_month" BETWEEN 1 AND 31 AND "day_of_week" IS NULL)
        OR
        ("frequency" = 'weekly' AND "day_of_week" BETWEEN 0 AND 6 AND "day_of_month" IS NULL)
    ),
    CONSTRAINT "recurrent_rules_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "recurrent_rules_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "recurrent_rules_bucket_id_fkey" FOREIGN KEY ("bucket_id") REFERENCES "buckets"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "reminders" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "recurrent_rule_id" UUID NOT NULL,
    "scheduled_for" DATE NOT NULL,
    "account_id" UUID NOT NULL,
    "bucket_id" UUID NOT NULL,
    "amount_expected" DECIMAL(18,4) NOT NULL,
    "status" "ReminderStatus" NOT NULL DEFAULT 'pending',
    "responded_at" TIMESTAMPTZ,
    CONSTRAINT "reminders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "reminders_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "reminders_recurrent_rule_id_fkey" FOREIGN KEY ("recurrent_rule_id") REFERENCES "recurrent_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

ALTER TABLE "movements" ADD COLUMN "recurrent_rule_id" UUID,
ADD COLUMN "reminder_id" UUID;

ALTER TABLE "movements" ADD CONSTRAINT "movements_recurrent_rule_id_fkey" FOREIGN KEY ("recurrent_rule_id") REFERENCES "recurrent_rules"("id") ON DELETE SET NULL ON UPDATE CASCADE,
ADD CONSTRAINT "movements_reminder_id_fkey" FOREIGN KEY ("reminder_id") REFERENCES "reminders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE UNIQUE INDEX "movements_reminder_id_key" ON "movements"("reminder_id");
CREATE INDEX "recurrent_active_next_idx" ON "recurrent_rules"("next_run_at") WHERE "active" = true;
CREATE INDEX "reminders_user_status_idx" ON "reminders"("user_id", "status");
CREATE UNIQUE INDEX "reminders_recurrent_rule_id_scheduled_for_key" ON "reminders"("recurrent_rule_id", "scheduled_for");
