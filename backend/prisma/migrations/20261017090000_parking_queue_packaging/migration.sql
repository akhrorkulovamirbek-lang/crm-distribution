-- CreateEnum
CREATE TYPE "OrderPackaging" AS ENUM ('BULK', 'BAG');

-- AlterEnum
ALTER TYPE "WeighingStatus" ADD VALUE 'QUEUED';

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "packaging" "OrderPackaging";

-- AlterTable
ALTER TABLE "weighings" ADD COLUMN     "arrived_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ALTER COLUMN "status" SET DEFAULT 'QUEUED',
ALTER COLUMN "tare_weight" DROP NOT NULL,
ALTER COLUMN "tare_at" DROP NOT NULL,
ALTER COLUMN "tare_at" DROP DEFAULT;


-- Trucks weighed before the queue existed arrived when they were first weighed.
UPDATE "weighings" SET "arrived_at" = "tare_at" WHERE "tare_at" IS NOT NULL;
