CREATE TYPE "WealthDebtKind" AS ENUM ('none', 'already_recorded', 'external');

CREATE TABLE "wealth_assets" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "currency" "Currency" NOT NULL,
  "resale_value" DECIMAL(18,4) NOT NULL,
  "valued_on" DATE NOT NULL,
  "debt_kind" "WealthDebtKind" NOT NULL DEFAULT 'none',
  "debt_amount" DECIMAL(18,4),
  "debt_as_of" DATE,
  "note" VARCHAR(500),
  "archived_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL,
  CONSTRAINT "wealth_assets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "wealth_assets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "wealth_assets_resale_nonnegative" CHECK ("resale_value" >= 0),
  CONSTRAINT "wealth_assets_debt_consistent" CHECK (
    ("debt_kind" IN ('none', 'already_recorded') AND "debt_amount" IS NULL AND "debt_as_of" IS NULL)
    OR ("debt_kind" = 'external' AND "debt_amount" IS NOT NULL AND "debt_amount" > 0 AND "debt_as_of" IS NOT NULL)
  )
);

CREATE INDEX "wealth_assets_user_id_archived_at_idx" ON "wealth_assets"("user_id", "archived_at");
