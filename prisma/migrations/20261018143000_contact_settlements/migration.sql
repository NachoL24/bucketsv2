-- AlterTable
ALTER TABLE "contact_ledger_entries" ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'adjustment',
ADD COLUMN     "reverses_entry_id" UUID,
ADD COLUMN     "settlement_id" UUID;

-- AlterTable
ALTER TABLE "recoveries" ADD COLUMN     "settlement_kind" TEXT;

-- CreateTable
CREATE TABLE "contact_settlements" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "contact_id" UUID NOT NULL,
    "account_id" UUID,
    "currency" "Currency" NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "direction" TEXT NOT NULL,
    "client_mutation_id" UUID NOT NULL,
    "request" JSONB NOT NULL,
    "detail" JSONB NOT NULL,
    "reverses_id" UUID,
    "reversed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contact_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contact_migrations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "movement_id" UUID NOT NULL,
    "contact_id" UUID NOT NULL,
    "detail" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contact_migrations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "contact_settlements_reverses_id_key" ON "contact_settlements"("reverses_id");

-- CreateIndex
CREATE INDEX "contact_settlements_user_id_contact_id_idx" ON "contact_settlements"("user_id", "contact_id");

-- CreateIndex
CREATE UNIQUE INDEX "contact_settlements_id_user_id_key" ON "contact_settlements"("id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "contact_settlements_user_id_client_mutation_id_key" ON "contact_settlements"("user_id", "client_mutation_id");

-- CreateIndex
CREATE UNIQUE INDEX "contact_migrations_movement_id_key" ON "contact_migrations"("movement_id");

-- CreateIndex
CREATE UNIQUE INDEX "contact_ledger_entries_reverses_entry_id_key" ON "contact_ledger_entries"("reverses_entry_id");

-- AddForeignKey
ALTER TABLE "contact_ledger_entries" ADD CONSTRAINT "contact_ledger_entries_settlement_id_user_id_fkey" FOREIGN KEY ("settlement_id", "user_id") REFERENCES "contact_settlements"("id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_ledger_entries" ADD CONSTRAINT "contact_ledger_entries_reverses_entry_id_fkey" FOREIGN KEY ("reverses_entry_id") REFERENCES "contact_ledger_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_settlements" ADD CONSTRAINT "contact_settlements_contact_id_user_id_fkey" FOREIGN KEY ("contact_id", "user_id") REFERENCES "contacts"("id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Existing immutable ledger rows are interpreted using their source movement; no backfill rewrites them.
ALTER TABLE contact_settlements ADD CONSTRAINT contact_settlement_valid CHECK (amount >= 0 AND direction IN ('receive', 'pay', 'offset', 'reverse'));
