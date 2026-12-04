-- CreateTable
CREATE TABLE "client_prices" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "client_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "price" DECIMAL(14,2),
    "effective_from" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_user_id" TEXT NOT NULL,

    CONSTRAINT "client_prices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_plans" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "client_id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "tonnes" DECIMAL(14,3) NOT NULL,
    "amount" DECIMAL(16,2),
    "comment" TEXT,
    "updated_by_user_id" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sales_plans_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_prices_client_id_product_id_effective_from_idx" ON "client_prices"("client_id", "product_id", "effective_from");

-- CreateIndex
CREATE INDEX "sales_plans_organization_id_month_idx" ON "sales_plans"("organization_id", "month");

-- CreateIndex
CREATE UNIQUE INDEX "sales_plans_client_id_month_key" ON "sales_plans"("client_id", "month");

