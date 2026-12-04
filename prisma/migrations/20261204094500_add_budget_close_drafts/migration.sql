CREATE TABLE "budget_close_drafts" (
    "user_id" UUID NOT NULL,
    "month" VARCHAR(7) NOT NULL,
    "currency" "Currency" NOT NULL,
    "snapshot" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMPTZ NOT NULL,
    CONSTRAINT "budget_close_drafts_pkey" PRIMARY KEY ("user_id", "month"),
    CONSTRAINT "budget_close_drafts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "budget_close_drafts_month_check" CHECK ("month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    CONSTRAINT "budget_close_drafts_revision_check" CHECK ("revision" > 0)
);
