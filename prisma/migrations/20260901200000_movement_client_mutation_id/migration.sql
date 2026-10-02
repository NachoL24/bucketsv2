ALTER TABLE "movements" ADD COLUMN "client_mutation_id" TEXT;

CREATE UNIQUE INDEX "movements_user_client_mutation_key"
ON "movements"("user_id", "client_mutation_id");
