-- A timestamp is insufficient to reconstruct append order: PostgreSQL CURRENT_TIMESTAMP
-- is transaction-scoped. Assign each immutable contact-ledger event a monotonic sequence.
BEGIN;

CREATE SEQUENCE "contact_ledger_entries_sequence_seq";

ALTER TABLE "contact_ledger_entries"
  ADD COLUMN "sequence" BIGINT;

-- The existing ledger trigger correctly blocks ordinary mutations. Disable it only
-- for this one-time, deterministic metadata backfill, then restore it before commit.
ALTER TABLE "contact_ledger_entries"
  DISABLE TRIGGER "contact_ledger_entries_immutable";

WITH ordered_entries AS MATERIALIZED (
  SELECT "id", row_number() OVER (ORDER BY "created_at" ASC, "id" ASC)::BIGINT AS "sequence"
  FROM "contact_ledger_entries"
)
UPDATE "contact_ledger_entries" AS entry
SET "sequence" = ordered_entries."sequence"
FROM ordered_entries
WHERE entry."id" = ordered_entries."id";

ALTER TABLE "contact_ledger_entries"
  ENABLE TRIGGER "contact_ledger_entries_immutable";

ALTER TABLE "contact_ledger_entries"
  ALTER COLUMN "sequence" SET DEFAULT nextval('"contact_ledger_entries_sequence_seq"'),
  ALTER COLUMN "sequence" SET NOT NULL;

ALTER SEQUENCE "contact_ledger_entries_sequence_seq"
  OWNED BY "contact_ledger_entries"."sequence";

SELECT setval(
  '"contact_ledger_entries_sequence_seq"',
  GREATEST(COALESCE((SELECT MAX("sequence") FROM "contact_ledger_entries"), 1), 1),
  EXISTS (SELECT 1 FROM "contact_ledger_entries")
);

CREATE UNIQUE INDEX "contact_ledger_entries_sequence_key"
  ON "contact_ledger_entries"("sequence");

COMMIT;
