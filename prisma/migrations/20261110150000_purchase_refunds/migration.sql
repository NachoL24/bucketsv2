ALTER TYPE "MovementType" ADD VALUE 'purchase_refund';
ALTER TABLE movements ADD COLUMN original_purchase_id UUID;
CREATE INDEX movements_original_purchase_idx ON movements(original_purchase_id);
ALTER TABLE movements ADD CONSTRAINT movements_original_purchase_user_fkey
  FOREIGN KEY (original_purchase_id, user_id) REFERENCES movements(id, user_id) ON DELETE RESTRICT ON UPDATE CASCADE;
-- Type validation lives in the domain service. The composite FK prevents a
-- cross-user purchase link even for writes outside that service.
