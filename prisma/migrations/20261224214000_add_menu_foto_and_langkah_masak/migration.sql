-- Additive migration for Menu recipe steps & menu photo URL/status, plus optional KontenMenu imageUrl
ALTER TABLE "menu" ADD COLUMN IF NOT EXISTS "deskripsi" TEXT;
ALTER TABLE "menu" ADD COLUMN IF NOT EXISTS "foto_url" TEXT;
ALTER TABLE "menu" ADD COLUMN IF NOT EXISTS "foto_status" VARCHAR(30);
ALTER TABLE "menu" ADD COLUMN IF NOT EXISTS "estimasi_menit" INTEGER;
ALTER TABLE "menu" ADD COLUMN IF NOT EXISTS "langkah_masak" JSONB;

ALTER TABLE "konten_menu" ADD COLUMN IF NOT EXISTS "image_url" TEXT;
