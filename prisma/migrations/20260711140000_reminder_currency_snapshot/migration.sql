-- Snapshot currency so an edited rule never changes a pending reminder display.
ALTER TABLE "reminders" ADD COLUMN "currency" "Currency";

UPDATE "reminders" AS reminder
SET "currency" = rule."currency"
FROM "recurrent_rules" AS rule
WHERE rule."id" = reminder."recurrent_rule_id";

ALTER TABLE "reminders" ALTER COLUMN "currency" SET NOT NULL;
