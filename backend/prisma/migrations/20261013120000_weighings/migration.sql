-- CreateEnum
CREATE TYPE "WeighingStatus" AS ENUM ('LOADING', 'COMPLETED', 'CANCELLED');

-- CreateTable
CREATE TABLE "weighings" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "order_item_id" TEXT NOT NULL,
    "status" "WeighingStatus" NOT NULL DEFAULT 'LOADING',
    "vehicle_number" TEXT NOT NULL,
    "driver_name" TEXT,
    "driver_phone" TEXT,
    "tare_weight" DECIMAL(14,3) NOT NULL,
    "gross_weight" DECIMAL(14,3),
    "net_weight" DECIMAL(14,3),
    "tare_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "gross_at" TIMESTAMP(3),
    "comment" TEXT,
    "cancel_reason" TEXT,
    "shipment_id" TEXT,
    "created_by_user_id" TEXT NOT NULL,
    "completed_by_user_id" TEXT,

    CONSTRAINT "weighings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "weighings_shipment_id_key" ON "weighings"("shipment_id");

-- CreateIndex
CREATE INDEX "weighings_organization_id_status_idx" ON "weighings"("organization_id", "status");

-- CreateIndex
CREATE INDEX "weighings_order_id_idx" ON "weighings"("order_id");

-- AddForeignKey
ALTER TABLE "weighings" ADD CONSTRAINT "weighings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "weighings" ADD CONSTRAINT "weighings_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "weighings" ADD CONSTRAINT "weighings_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "weighings" ADD CONSTRAINT "weighings_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

