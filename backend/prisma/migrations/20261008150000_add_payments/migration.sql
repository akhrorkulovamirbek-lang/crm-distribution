-- CreateTable
CREATE TABLE "payments" (
    "id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "payment_date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "method" TEXT NOT NULL,
    "comment" TEXT,
    "created_by_user_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payments_legal_entity_id_payment_date_idx" ON "payments"("legal_entity_id", "payment_date");

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_legal_entity_id_fkey" FOREIGN KEY ("legal_entity_id") REFERENCES "legal_entities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

