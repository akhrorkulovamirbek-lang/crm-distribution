-- Dealer's own customers: a client can belong to a dealer (everything goes through the dealer).
ALTER TABLE "clients" ADD COLUMN "dealer_id" TEXT;
CREATE INDEX "clients_dealer_id_idx" ON "clients"("dealer_id");
ALTER TABLE "clients" ADD CONSTRAINT "clients_dealer_id_fkey" FOREIGN KEY ("dealer_id") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Paying a supplier with our own product (цемент) instead of money.
ALTER TYPE "MoneyMethod" ADD VALUE 'GOODS';

-- Raw material used up by production (end-of-shift report import).
ALTER TYPE "StockMovementType" ADD VALUE 'PRODUCTION_USE';

-- Price-list price kept next to the price the manager set in the order.
ALTER TABLE "order_items" ADD COLUMN "list_price" DECIMAL(14,2);
