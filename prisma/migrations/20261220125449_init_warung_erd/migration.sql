-- CreateEnum
CREATE TYPE "peran_pengguna" AS ENUM ('pemilik', 'staf', 'agen');

-- CreateEnum
CREATE TYPE "satuan_dasar" AS ENUM ('gram', 'ml', 'pcs');

-- CreateEnum
CREATE TYPE "tipe_impor_stok" AS ENUM ('manual', 'csv', 'foto_nota');

-- CreateEnum
CREATE TYPE "status_impor_stok" AS ENUM ('diproses', 'menunggu_konfirmasi', 'dikonfirmasi', 'ditolak');

-- CreateEnum
CREATE TYPE "tipe_mutasi_stok" AS ENUM ('masuk', 'pakai', 'buang', 'koreksi');

-- CreateEnum
CREATE TYPE "metode_hpp" AS ENUM ('fefo', 'rata_rata_tertimbang', 'harga_beli_terakhir');

-- CreateEnum
CREATE TYPE "status_menu_harian" AS ENUM ('draft', 'menunggu_approval', 'disetujui', 'dipublikasi', 'ditolak');

-- CreateEnum
CREATE TYPE "status_pesanan" AS ENUM ('draft', 'menunggu_approval', 'disetujui', 'terkirim', 'diterima', 'dibatalkan', 'ditolak');

-- CreateEnum
CREATE TYPE "status_permintaan_ubah_harga" AS ENUM ('draft', 'menunggu_approval', 'disetujui', 'diterapkan', 'ditolak', 'dibatalkan');

-- CreateEnum
CREATE TYPE "kanal_konten" AS ENUM ('wa', 'story');

-- CreateEnum
CREATE TYPE "status_konten_menu" AS ENUM ('draft', 'menunggu_approval', 'disetujui', 'dipublikasi');

-- CreateEnum
CREATE TYPE "jenis_approval" AS ENUM ('kirim_pesanan', 'ubah_harga', 'publikasi_menu');

-- CreateEnum
CREATE TYPE "status_approval" AS ENUM ('menunggu', 'disetujui', 'ditolak', 'revisi', 'kedaluwarsa');

-- CreateTable
CREATE TABLE "pengguna" (
    "id" UUID NOT NULL,
    "nama" VARCHAR(120) NOT NULL,
    "peran" "peran_pengguna" NOT NULL,
    "kontak" VARCHAR(120),
    "aktif" BOOLEAN NOT NULL DEFAULT true,
    "dibuat_pada" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pengguna_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pengaturan" (
    "kunci" VARCHAR(100) NOT NULL,
    "nilai" JSONB NOT NULL,
    "diubah_oleh" UUID,
    "diubah_pada" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pengaturan_pkey" PRIMARY KEY ("kunci")
);

-- CreateTable
CREATE TABLE "bahan" (
    "id" UUID NOT NULL,
    "nama" VARCHAR(150) NOT NULL,
    "kategori" VARCHAR(80),
    "satuan_dasar" "satuan_dasar" NOT NULL,
    "stok_minimum" DECIMAL(14,4) NOT NULL DEFAULT 0,
    "umur_simpan_default_hari" INTEGER,
    "aktif" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "bahan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bahan_alias" (
    "id" UUID NOT NULL,
    "bahan_id" UUID NOT NULL,
    "alias" VARCHAR(150) NOT NULL,

    CONSTRAINT "bahan_alias_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "impor_stok" (
    "id" UUID NOT NULL,
    "pengguna_id" UUID NOT NULL,
    "tipe" "tipe_impor_stok" NOT NULL,
    "file_url" TEXT,
    "hasil_ekstraksi" JSONB,
    "status" "status_impor_stok" NOT NULL DEFAULT 'diproses',
    "dibuat_pada" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "impor_stok_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier" (
    "id" UUID NOT NULL,
    "nama" VARCHAR(150) NOT NULL,
    "kontak_wa" VARCHAR(60),
    "lead_time_hari" INTEGER NOT NULL DEFAULT 0,
    "minimum_order" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "aktif" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "supplier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "batch_stok" (
    "id" UUID NOT NULL,
    "bahan_id" UUID NOT NULL,
    "impor_id" UUID,
    "qty_awal" DECIMAL(14,4) NOT NULL,
    "qty_sisa" DECIMAL(14,4) NOT NULL,
    "harga_per_satuan_dasar" DECIMAL(14,4) NOT NULL,
    "tgl_masuk" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "tgl_kedaluwarsa" DATE,
    "kedaluwarsa_estimasi" BOOLEAN NOT NULL DEFAULT false,
    "supplier_id" UUID,

    CONSTRAINT "batch_stok_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mutasi_stok" (
    "id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "tipe" "tipe_mutasi_stok" NOT NULL,
    "qty" DECIMAL(14,4) NOT NULL,
    "referensi_tipe" VARCHAR(60),
    "referensi_id" UUID,
    "dibuat_pada" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mutasi_stok_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "menu" (
    "id" UUID NOT NULL,
    "nama" VARCHAR(150) NOT NULL,
    "kategori" VARCHAR(80),
    "jumlah_porsi_resep" INTEGER NOT NULL DEFAULT 1,
    "harga_jual" DECIMAL(14,2) NOT NULL,
    "target_margin_pct" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "aktif" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "menu_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "resep_item" (
    "id" UUID NOT NULL,
    "menu_id" UUID NOT NULL,
    "bahan_id" UUID NOT NULL,
    "qty" DECIMAL(14,4) NOT NULL,
    "satuan_dasar" "satuan_dasar" NOT NULL,
    "susut_pct" DECIMAL(6,2) NOT NULL DEFAULT 0,

    CONSTRAINT "resep_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "snapshot_hpp" (
    "id" UUID NOT NULL,
    "menu_id" UUID NOT NULL,
    "tanggal" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "metode" "metode_hpp" NOT NULL,
    "hpp" DECIMAL(14,2) NOT NULL,
    "harga_jual" DECIMAL(14,2) NOT NULL,
    "margin_rp" DECIMAL(14,2) NOT NULL,
    "margin_pct" DECIMAL(6,2) NOT NULL,
    "rincian" JSONB NOT NULL,

    CONSTRAINT "snapshot_hpp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "menu_harian" (
    "id" UUID NOT NULL,
    "tanggal" DATE NOT NULL,
    "status" "status_menu_harian" NOT NULL DEFAULT 'draft',
    "alasan_strategi" TEXT,
    "estimasi_limbah_dihindari_rp" DECIMAL(14,2) NOT NULL DEFAULT 0,

    CONSTRAINT "menu_harian_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "menu_harian_item" (
    "id" UUID NOT NULL,
    "menu_harian_id" UUID NOT NULL,
    "menu_id" UUID NOT NULL,
    "target_porsi" INTEGER NOT NULL,
    "skor" DECIMAL(10,4),
    "alasan" TEXT,
    "batch_penyelamat" JSONB,

    CONSTRAINT "menu_harian_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "harga_supplier" (
    "id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "bahan_id" UUID NOT NULL,
    "harga" DECIMAL(14,2) NOT NULL,
    "satuan_kemasan" VARCHAR(60) NOT NULL,
    "isi_kemasan_satuan_dasar" DECIMAL(14,4) NOT NULL,
    "berlaku_dari" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sumber" VARCHAR(80),

    CONSTRAINT "harga_supplier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "usulan_restock" (
    "id" UUID NOT NULL,
    "menu_harian_id" UUID NOT NULL,
    "bahan_id" UUID NOT NULL,
    "qty_kurang" DECIMAL(14,4) NOT NULL,
    "dibuat_pada" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usulan_restock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "usulan_restock_opsi" (
    "id" UUID NOT NULL,
    "usulan_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "qty_order" DECIMAL(14,4) NOT NULL,
    "harga_satuan" DECIMAL(14,2) NOT NULL,
    "total" DECIMAL(14,2) NOT NULL,
    "peringkat" INTEGER NOT NULL,
    "dipilih" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "usulan_restock_opsi_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pesanan" (
    "id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "status" "status_pesanan" NOT NULL DEFAULT 'draft',
    "total" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "teks_pesanan" TEXT,
    "dibuat_oleh_agen" BOOLEAN NOT NULL DEFAULT true,
    "dibuat_pada" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pesanan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pesanan_item" (
    "id" UUID NOT NULL,
    "pesanan_id" UUID NOT NULL,
    "bahan_id" UUID NOT NULL,
    "qty" DECIMAL(14,4) NOT NULL,
    "satuan" VARCHAR(60) NOT NULL,
    "harga_satuan" DECIMAL(14,2) NOT NULL,
    "subtotal" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "pesanan_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "permintaan_ubah_harga" (
    "id" UUID NOT NULL,
    "menu_id" UUID NOT NULL,
    "harga_lama" DECIMAL(14,2) NOT NULL,
    "harga_baru" DECIMAL(14,2) NOT NULL,
    "margin_baru_pct" DECIMAL(6,2) NOT NULL,
    "alasan" TEXT,
    "status" "status_permintaan_ubah_harga" NOT NULL DEFAULT 'draft',
    "dibuat_pada" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "permintaan_ubah_harga_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "konten_menu" (
    "id" UUID NOT NULL,
    "menu_harian_id" UUID NOT NULL,
    "kanal" "kanal_konten" NOT NULL,
    "gaya" VARCHAR(60) NOT NULL,
    "versi" INTEGER NOT NULL DEFAULT 1,
    "teks" TEXT NOT NULL,
    "status" "status_konten_menu" NOT NULL DEFAULT 'draft',
    "dipublikasi_pada" TIMESTAMPTZ,

    CONSTRAINT "konten_menu_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval" (
    "id" UUID NOT NULL,
    "jenis" "jenis_approval" NOT NULL,
    "target_tipe" VARCHAR(60) NOT NULL,
    "target_id" UUID NOT NULL,
    "payload_snapshot" JSONB NOT NULL,
    "payload_hash" VARCHAR(128) NOT NULL,
    "status" "status_approval" NOT NULL DEFAULT 'menunggu',
    "diminta_pada" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "berlaku_sampai" TIMESTAMPTZ NOT NULL,
    "diputuskan_oleh" UUID,
    "diputuskan_pada" TIMESTAMPTZ,
    "catatan" TEXT,

    CONSTRAINT "approval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_run" (
    "id" UUID NOT NULL,
    "pengguna_id" UUID NOT NULL,
    "pemicu" VARCHAR(120) NOT NULL,
    "mulai" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "selesai" TIMESTAMPTZ,
    "status" VARCHAR(40) NOT NULL,

    CONSTRAINT "agent_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tool_call_log" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "nama_tool" VARCHAR(100) NOT NULL,
    "input" JSONB NOT NULL,
    "output" JSONB,
    "status" VARCHAR(40) NOT NULL,
    "durasi_ms" INTEGER NOT NULL DEFAULT 0,
    "dibuat_pada" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tool_call_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "bahan_alias_alias_idx" ON "bahan_alias"("alias");

-- CreateIndex
CREATE UNIQUE INDEX "bahan_alias_bahan_id_alias_key" ON "bahan_alias"("bahan_id", "alias");

-- CreateIndex
CREATE INDEX "impor_stok_pengguna_id_idx" ON "impor_stok"("pengguna_id");

-- CreateIndex
CREATE INDEX "batch_stok_bahan_id_tgl_kedaluwarsa_idx" ON "batch_stok"("bahan_id", "tgl_kedaluwarsa");

-- CreateIndex
CREATE INDEX "mutasi_stok_batch_id_idx" ON "mutasi_stok"("batch_id");

-- CreateIndex
CREATE UNIQUE INDEX "resep_item_menu_id_bahan_id_key" ON "resep_item"("menu_id", "bahan_id");

-- CreateIndex
CREATE INDEX "snapshot_hpp_menu_id_tanggal_idx" ON "snapshot_hpp"("menu_id", "tanggal");

-- CreateIndex
CREATE INDEX "menu_harian_tanggal_idx" ON "menu_harian"("tanggal");

-- CreateIndex
CREATE UNIQUE INDEX "menu_harian_item_menu_harian_id_menu_id_key" ON "menu_harian_item"("menu_harian_id", "menu_id");

-- CreateIndex
CREATE INDEX "harga_supplier_supplier_id_bahan_id_idx" ON "harga_supplier"("supplier_id", "bahan_id");

-- CreateIndex
CREATE INDEX "usulan_restock_menu_harian_id_idx" ON "usulan_restock"("menu_harian_id");

-- CreateIndex
CREATE INDEX "usulan_restock_opsi_usulan_id_idx" ON "usulan_restock_opsi"("usulan_id");

-- CreateIndex
CREATE INDEX "pesanan_supplier_id_status_idx" ON "pesanan"("supplier_id", "status");

-- CreateIndex
CREATE INDEX "pesanan_item_pesanan_id_idx" ON "pesanan_item"("pesanan_id");

-- CreateIndex
CREATE INDEX "permintaan_ubah_harga_menu_id_idx" ON "permintaan_ubah_harga"("menu_id");

-- CreateIndex
CREATE INDEX "konten_menu_menu_harian_id_idx" ON "konten_menu"("menu_harian_id");

-- CreateIndex
CREATE INDEX "approval_target_tipe_target_id_idx" ON "approval"("target_tipe", "target_id");

-- CreateIndex
CREATE INDEX "approval_status_idx" ON "approval"("status");

-- CreateIndex
CREATE INDEX "agent_run_pengguna_id_idx" ON "agent_run"("pengguna_id");

-- CreateIndex
CREATE INDEX "tool_call_log_run_id_idx" ON "tool_call_log"("run_id");

-- AddForeignKey
ALTER TABLE "pengaturan" ADD CONSTRAINT "pengaturan_diubah_oleh_fkey" FOREIGN KEY ("diubah_oleh") REFERENCES "pengguna"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bahan_alias" ADD CONSTRAINT "bahan_alias_bahan_id_fkey" FOREIGN KEY ("bahan_id") REFERENCES "bahan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "impor_stok" ADD CONSTRAINT "impor_stok_pengguna_id_fkey" FOREIGN KEY ("pengguna_id") REFERENCES "pengguna"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "batch_stok" ADD CONSTRAINT "batch_stok_bahan_id_fkey" FOREIGN KEY ("bahan_id") REFERENCES "bahan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "batch_stok" ADD CONSTRAINT "batch_stok_impor_id_fkey" FOREIGN KEY ("impor_id") REFERENCES "impor_stok"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "batch_stok" ADD CONSTRAINT "batch_stok_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mutasi_stok" ADD CONSTRAINT "mutasi_stok_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "batch_stok"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "resep_item" ADD CONSTRAINT "resep_item_menu_id_fkey" FOREIGN KEY ("menu_id") REFERENCES "menu"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "resep_item" ADD CONSTRAINT "resep_item_bahan_id_fkey" FOREIGN KEY ("bahan_id") REFERENCES "bahan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "snapshot_hpp" ADD CONSTRAINT "snapshot_hpp_menu_id_fkey" FOREIGN KEY ("menu_id") REFERENCES "menu"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "menu_harian_item" ADD CONSTRAINT "menu_harian_item_menu_harian_id_fkey" FOREIGN KEY ("menu_harian_id") REFERENCES "menu_harian"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "menu_harian_item" ADD CONSTRAINT "menu_harian_item_menu_id_fkey" FOREIGN KEY ("menu_id") REFERENCES "menu"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "harga_supplier" ADD CONSTRAINT "harga_supplier_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "harga_supplier" ADD CONSTRAINT "harga_supplier_bahan_id_fkey" FOREIGN KEY ("bahan_id") REFERENCES "bahan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "usulan_restock" ADD CONSTRAINT "usulan_restock_menu_harian_id_fkey" FOREIGN KEY ("menu_harian_id") REFERENCES "menu_harian"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "usulan_restock" ADD CONSTRAINT "usulan_restock_bahan_id_fkey" FOREIGN KEY ("bahan_id") REFERENCES "bahan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "usulan_restock_opsi" ADD CONSTRAINT "usulan_restock_opsi_usulan_id_fkey" FOREIGN KEY ("usulan_id") REFERENCES "usulan_restock"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "usulan_restock_opsi" ADD CONSTRAINT "usulan_restock_opsi_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pesanan" ADD CONSTRAINT "pesanan_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pesanan_item" ADD CONSTRAINT "pesanan_item_pesanan_id_fkey" FOREIGN KEY ("pesanan_id") REFERENCES "pesanan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pesanan_item" ADD CONSTRAINT "pesanan_item_bahan_id_fkey" FOREIGN KEY ("bahan_id") REFERENCES "bahan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permintaan_ubah_harga" ADD CONSTRAINT "permintaan_ubah_harga_menu_id_fkey" FOREIGN KEY ("menu_id") REFERENCES "menu"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "konten_menu" ADD CONSTRAINT "konten_menu_menu_harian_id_fkey" FOREIGN KEY ("menu_harian_id") REFERENCES "menu_harian"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval" ADD CONSTRAINT "approval_diputuskan_oleh_fkey" FOREIGN KEY ("diputuskan_oleh") REFERENCES "pengguna"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_run" ADD CONSTRAINT "agent_run_pengguna_id_fkey" FOREIGN KEY ("pengguna_id") REFERENCES "pengguna"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tool_call_log" ADD CONSTRAINT "tool_call_log_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "agent_run"("id") ON DELETE CASCADE ON UPDATE CASCADE;
