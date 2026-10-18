CREATE TABLE "auth_rate_limits" (
    "key_hash" VARCHAR(64) NOT NULL PRIMARY KEY,
    "attempts" INTEGER NOT NULL CHECK ("attempts" > 0),
    "expires_at" TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX "auth_rate_limits_expires_at_idx" ON "auth_rate_limits"("expires_at");
