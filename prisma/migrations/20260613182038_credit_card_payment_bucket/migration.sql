-- AlterTable
ALTER TABLE "accounts" ADD COLUMN     "payment_bucket_id" UUID;

-- AddForeignKey (DEFERRABLE editado a mano: Prisma no lo genera, §2.10/R6-E).
-- En el schema actual no hay ciclo real accounts<->buckets, así que el deferred
-- es precautorio (permite insertar account+bucket en cualquier orden dentro de
-- una tx); igual lo dejamos para honrar la decisión documentada del spec.
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_payment_bucket_id_fkey" FOREIGN KEY ("payment_bucket_id") REFERENCES "buckets"("id") ON DELETE RESTRICT ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;

-- CHECK manual: una credit_card SIEMPRE tiene su bucket reserve de pago (§2.2).
ALTER TABLE "accounts" ADD CONSTRAINT "credit_card_has_payment_bucket" CHECK (
  type != 'credit_card' OR payment_bucket_id IS NOT NULL
);
