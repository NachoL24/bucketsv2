-- Auditable envelope-allocation legs for account currency exchanges.
ALTER TYPE "MovementType" ADD VALUE 'bucket_exchange';

-- Link allocation legs to their account exchange so deleting/reverting the exchange
-- cascades its allocation legs instead of leaving budget balances partially changed.
ALTER TABLE "movements" ADD COLUMN "parent_movement_id" UUID;
ALTER TABLE "movements"
  ADD CONSTRAINT "movements_parent_movement_id_fkey"
  FOREIGN KEY ("parent_movement_id") REFERENCES "movements"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
