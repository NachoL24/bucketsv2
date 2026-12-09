CREATE TABLE "fixed_budget_fundings" (
  "user_id" UUID NOT NULL,
  "mutation_id" UUID NOT NULL,
  "preview_token" VARCHAR(64) NOT NULL,
  "signature" VARCHAR(64) NOT NULL,
  "allocations" JSONB NOT NULL,
  "result" JSONB NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "fixed_budget_fundings_pkey" PRIMARY KEY ("user_id", "mutation_id"),
  CONSTRAINT "fixed_budget_fundings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "fixed_budget_fundings_user_id_created_at_idx" ON "fixed_budget_fundings"("user_id", "created_at");
