-- Refresh-token lineage is hash-only. Existing sessions each form their own
-- family; every rotation records its parent and keeps the same family ID.
ALTER TABLE "mobile_refresh_sessions"
ADD COLUMN "family_id" UUID,
ADD COLUMN "parent_session_id" UUID;

UPDATE "mobile_refresh_sessions"
SET "family_id" = "id";

ALTER TABLE "mobile_refresh_sessions"
ALTER COLUMN "family_id" SET NOT NULL,
ALTER COLUMN "family_id" SET DEFAULT gen_random_uuid();

CREATE INDEX "mobile_refresh_sessions_user_family_id_idx"
ON "mobile_refresh_sessions"("user_id", "family_id");

CREATE INDEX "mobile_refresh_sessions_parent_session_id_idx"
ON "mobile_refresh_sessions"("parent_session_id");

ALTER TABLE "mobile_refresh_sessions"
ADD CONSTRAINT "mobile_refresh_sessions_parent_session_id_fkey"
FOREIGN KEY ("parent_session_id") REFERENCES "mobile_refresh_sessions"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
