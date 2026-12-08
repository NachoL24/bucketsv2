CREATE TABLE "budget_resets" (
    "user_id" UUID NOT NULL,
    "month" TEXT NOT NULL,
    "cutoff" TIMESTAMPTZ NOT NULL,
    "currency" "Currency" NOT NULL,
    "format_version" INTEGER NOT NULL,
    "preview_hash" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "confirmed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "budget_resets_pkey" PRIMARY KEY ("user_id", "month"),
    CONSTRAINT "budget_resets_month_check" CHECK ("month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    CONSTRAINT "budget_resets_version_check" CHECK ("format_version" > 0),
    CONSTRAINT "budget_resets_hash_check" CHECK ("preview_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "budget_resets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
