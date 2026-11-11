-- Срок поставки сырья (дней) для прогноза закупа
ALTER TABLE "products" ADD COLUMN "lead_time_days" INTEGER;
