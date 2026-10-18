CREATE TABLE "google_identities" (
  "subject" TEXT NOT NULL PRIMARY KEY,
  "user_id" UUID NOT NULL UNIQUE REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "google_link_intents" (
  "token_hash" TEXT NOT NULL PRIMARY KEY,
  "user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "password_fingerprint" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ NOT NULL
);
CREATE INDEX "google_link_intents_user_id_idx" ON "google_link_intents"("user_id");
CREATE INDEX "google_link_intents_expires_at_idx" ON "google_link_intents"("expires_at");
