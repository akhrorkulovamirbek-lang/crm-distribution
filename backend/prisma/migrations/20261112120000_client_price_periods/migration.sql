-- AlterTable
ALTER TABLE "client_prices" ADD COLUMN     "comment" TEXT,
ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "valid_to" TIMESTAMP(3);

