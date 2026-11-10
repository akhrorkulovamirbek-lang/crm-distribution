-- CreateEnum
CREATE TYPE "ProductKind" AS ENUM ('FINISHED', 'RAW');

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "kind" "ProductKind" NOT NULL DEFAULT 'FINISHED';

-- AlterTable
ALTER TABLE "supplier_transactions" ADD COLUMN     "product_id" TEXT,
ADD COLUMN     "warehouse_id" TEXT;

