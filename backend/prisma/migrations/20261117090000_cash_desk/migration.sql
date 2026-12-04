-- CreateEnum
CREATE TYPE "CashAccount" AS ENUM ('CASH', 'BANK');

-- CreateEnum
CREATE TYPE "CashOperationType" AS ENUM ('OPENING', 'TRANSFER', 'INCOME');

-- CreateTable
CREATE TABLE "cash_operations" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "type" "CashOperationType" NOT NULL,
    "account" "CashAccount" NOT NULL,
    "to_account" "CashAccount",
    "amount" DECIMAL(16,2) NOT NULL,
    "date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "comment" TEXT,
    "created_by_user_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cash_operations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cash_operations_organization_id_date_idx" ON "cash_operations"("organization_id", "date");

