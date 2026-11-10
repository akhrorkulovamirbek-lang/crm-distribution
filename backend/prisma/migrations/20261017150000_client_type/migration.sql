-- CreateEnum
CREATE TYPE "ClientType" AS ENUM ('DEALER', 'CONCRETE_PLANT', 'PRECAST_PLANT', 'CONSTRUCTION', 'EXCHANGE', 'OTHER');

-- AlterTable
ALTER TABLE "clients" ADD COLUMN     "client_type" "ClientType";

