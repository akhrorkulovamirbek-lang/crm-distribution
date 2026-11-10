-- AlterTable
ALTER TABLE "weighings" ADD COLUMN     "release_comment" TEXT,
ADD COLUMN     "released_at" TIMESTAMP(3),
ADD COLUMN     "released_by_user_id" TEXT;

