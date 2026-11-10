-- AlterTable
ALTER TABLE "products" ADD COLUMN     "min_stock" DECIMAL(14,3);

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "telegram_events" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "telegram_link_code" TEXT,
ADD COLUMN     "telegram_link_code_expires_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "stored_files" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "original_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "path" TEXT NOT NULL,
    "created_by_user_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stored_files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "stored_files_organization_id_created_at_idx" ON "stored_files"("organization_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "users_telegram_link_code_key" ON "users"("telegram_link_code");

-- AddForeignKey
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

