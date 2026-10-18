-- CreateTable
CREATE TABLE "categorization_rules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "mode" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "conditions" JSONB NOT NULL,
    "actions" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "categorization_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "movement_rule_audits" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "movement_id" UUID NOT NULL,
    "rule_id" UUID,
    "reason" TEXT NOT NULL,
    "before" JSONB NOT NULL,
    "after" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "movement_rule_audits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rule_revisions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "rule_id" UUID NOT NULL,
    "detail" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rule_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "categorization_rules_user_id_enabled_priority_idx" ON "categorization_rules"("user_id", "enabled", "priority");

-- CreateIndex
CREATE UNIQUE INDEX "categorization_rules_id_user_id_key" ON "categorization_rules"("id", "user_id");

-- CreateIndex
CREATE INDEX "movement_rule_audits_movement_id_idx" ON "movement_rule_audits"("movement_id");

-- AddForeignKey
ALTER TABLE "categorization_rules" ADD CONSTRAINT "categorization_rules_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movement_rule_audits" ADD CONSTRAINT "movement_rule_audits_movement_id_user_id_fkey" FOREIGN KEY ("movement_id", "user_id") REFERENCES "movements"("id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movement_rule_audits" ADD CONSTRAINT "movement_rule_audits_rule_id_user_id_fkey" FOREIGN KEY ("rule_id", "user_id") REFERENCES "categorization_rules"("id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rule_revisions" ADD CONSTRAINT "rule_revisions_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "categorization_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

