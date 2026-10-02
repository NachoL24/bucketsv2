-- AlterTable
ALTER TABLE "movements" ADD COLUMN     "reserve_currency" "Currency",
ADD COLUMN     "reserve_delta" DECIMAL(18,4);

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "fx_rate_usd_ars" DECIMAL(18,8);
