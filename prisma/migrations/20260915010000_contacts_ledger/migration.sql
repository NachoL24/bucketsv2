-- Contacts are scoped to one user and keyed by a canonical normalized name.
CREATE TABLE "contacts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "normalized_name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ,

    CONSTRAINT "contacts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "contacts_id_user_key" ON "contacts"("id", "user_id");
CREATE UNIQUE INDEX "contacts_user_normalized_name_key" ON "contacts"("user_id", "normalized_name");
CREATE INDEX "contacts_user_idx" ON "contacts"("user_id");

ALTER TABLE "contacts"
  ADD CONSTRAINT "contacts_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Required for a tenant-safe composite source movement foreign key.
CREATE UNIQUE INDEX "movements_id_user_key" ON "movements"("id", "user_id");

-- A ledger row is immutable and signed: positive = contact owes the user;
-- negative = the user owes the contact. Currency is deliberately not converted.
CREATE TABLE "contact_ledger_entries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "contact_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "currency" "Currency" NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "description" TEXT,
    "source_movement_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contact_ledger_entries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "contact_ledger_entries_amount_nonzero" CHECK ("amount" <> 0)
);

CREATE INDEX "contact_ledger_entries_contact_currency_idx" ON "contact_ledger_entries"("contact_id", "currency");
CREATE INDEX "contact_ledger_entries_source_movement_idx" ON "contact_ledger_entries"("source_movement_id");

-- Composite keys prove both contact and source movement belong to the same user.
ALTER TABLE "contact_ledger_entries"
  ADD CONSTRAINT "contact_ledger_entries_contact_user_fkey"
  FOREIGN KEY ("contact_id", "user_id") REFERENCES "contacts"("id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "contact_ledger_entries"
  ADD CONSTRAINT "contact_ledger_entries_source_movement_user_fkey"
  FOREIGN KEY ("source_movement_id", "user_id") REFERENCES "movements"("id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Corrections are compensating rows; ledger history itself must never mutate.
CREATE FUNCTION "reject_contact_ledger_mutation"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'contact ledger entries are immutable; append a compensating entry instead';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "contact_ledger_entries_immutable"
  BEFORE UPDATE OR DELETE ON "contact_ledger_entries"
  FOR EACH ROW EXECUTE FUNCTION "reject_contact_ledger_mutation"();
