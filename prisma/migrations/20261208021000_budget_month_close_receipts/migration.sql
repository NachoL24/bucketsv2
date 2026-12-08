CREATE TABLE "budget_month_closes" (
    "user_id" UUID NOT NULL,
    "month" VARCHAR(7) NOT NULL,
    "cutoff" TIMESTAMPTZ NOT NULL,
    "currency" "Currency" NOT NULL,
    "format_version" INTEGER NOT NULL,
    "preview_hash" VARCHAR(64) NOT NULL,
    "snapshot" JSONB NOT NULL,
    "confirmed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "budget_month_closes_pkey" PRIMARY KEY ("user_id", "month"),
    CONSTRAINT "budget_month_closes_month_check" CHECK ("month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    CONSTRAINT "budget_month_closes_format_check" CHECK ("format_version" > 0),
    CONSTRAINT "budget_month_closes_preview_hash_check" CHECK ("preview_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "budget_month_closes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
