-- Mobile auth sessions are deliberately independent from MCP API keys.
CREATE TABLE "mobile_refresh_sessions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "access_token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "access_expires_at" TIMESTAMPTZ NOT NULL,
    "device_label" TEXT,
    "revoked_at" TIMESTAMPTZ,
    "rotated_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mobile_refresh_sessions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "mobile_refresh_sessions_token_hash_key"
ON "mobile_refresh_sessions"("token_hash");

CREATE UNIQUE INDEX "mobile_refresh_sessions_access_token_hash_key"
ON "mobile_refresh_sessions"("access_token_hash");

CREATE INDEX "mobile_refresh_sessions_user_id_idx"
ON "mobile_refresh_sessions"("user_id");

CREATE INDEX "mobile_refresh_sessions_expires_at_idx"
ON "mobile_refresh_sessions"("expires_at");

ALTER TABLE "mobile_refresh_sessions"
ADD CONSTRAINT "mobile_refresh_sessions_user_id_fkey"
FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
