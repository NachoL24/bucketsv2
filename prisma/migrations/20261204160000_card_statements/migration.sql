ALTER TABLE "accounts" ADD COLUMN "card_closing_day" INTEGER,
  ADD COLUMN "card_due_day" INTEGER,
  ADD CONSTRAINT "account_card_cycle_days_check" CHECK (
    ("card_closing_day" IS NULL AND "card_due_day" IS NULL)
    OR ("type" = 'credit_card' AND "card_closing_day" IS NOT NULL AND "card_due_day" IS NOT NULL
        AND "card_closing_day" BETWEEN 1 AND 31 AND "card_due_day" BETWEEN 1 AND 31));

CREATE TABLE "card_statements" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "account_id" UUID NOT NULL,
  "closed_on" DATE NOT NULL,
  "due_on" DATE NOT NULL,
  CONSTRAINT "card_statements_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "card_statements_due_after_close_check" CHECK ("due_on" > "closed_on")
);
CREATE UNIQUE INDEX "card_statements_account_closed_key" ON "card_statements" ("account_id", "closed_on");

CREATE TABLE "card_statement_entries" (
  "movement_id" UUID PRIMARY KEY,
  "statement_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "amount_applied" DECIMAL(18,4),
  CONSTRAINT "card_statement_entries_movement_id_fkey" FOREIGN KEY ("movement_id") REFERENCES "movements"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "card_statement_entries_statement_id_fkey" FOREIGN KEY ("statement_id") REFERENCES "card_statements"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "card_statement_entries_amount_check" CHECK (
    ("kind" = 'charge' AND "amount_applied" IS NULL) OR
    ("kind" = 'payment' AND "amount_applied" IS NOT NULL AND "amount_applied" > 0))
);
CREATE INDEX "card_statement_entries_statement_idx" ON "card_statement_entries" ("statement_id");
