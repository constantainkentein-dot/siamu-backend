-- CreateEnum
CREATE TYPE status_batch_stok AS ENUM ('aktif', 'kedaluwarsa', 'dibuang', 'habis');

-- AlterTable
ALTER TABLE approval ADD COLUMN     executed_at TIMESTAMPTZ,
ADD COLUMN     version INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE bahan ADD COLUMN     version INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE batch_stok ADD COLUMN     status status_batch_stok NOT NULL DEFAULT 'aktif',
ADD COLUMN     version INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE impor_stok ADD COLUMN     nomor_nota VARCHAR(100),
ADD COLUMN     supplier_id UUID,
ADD COLUMN     tgl_nota DATE,
ADD COLUMN     total_nota DECIMAL(14,2),
ADD COLUMN     version INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE konten_menu ADD COLUMN     validation_errors JSONB,
ADD COLUMN     version INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE menu ADD COLUMN     version INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE menu_harian ADD COLUMN     version INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE mutasi_stok ADD COLUMN     actor_id UUID,
ADD COLUMN     actor_type VARCHAR(20) NOT NULL DEFAULT 'user',
ADD COLUMN     alasan TEXT,
ADD COLUMN     menu_harian_id UUID,
ADD COLUMN     run_id UUID;

-- AlterTable
ALTER TABLE pengguna ADD COLUMN     version INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE permintaan_ubah_harga ADD COLUMN     version INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE pesanan ADD COLUMN     biaya_kirim DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     usulan_restock_id UUID,
ADD COLUMN     version INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE snapshot_hpp ADD COLUMN     computed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     input_hash VARCHAR(128);

-- AlterTable
ALTER TABLE supplier ADD COLUMN     biaya_kirim DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     version INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE usulan_restock ADD COLUMN     tgl_dibutuhkan DATE;

-- CreateTable
CREATE TABLE konversi_satuan (
    id UUID NOT NULL,
    bahan_id UUID NOT NULL,
    satuan VARCHAR(60) NOT NULL,
    faktor_ke_dasar DECIMAL(14,4) NOT NULL,

    CONSTRAINT konversi_satuan_pkey PRIMARY KEY (id)
);

-- CreateTable
CREATE TABLE idempotency_key (
    key VARCHAR(128) NOT NULL,
    method VARCHAR(10) NOT NULL,
    path VARCHAR(255) NOT NULL,
    request_hash VARCHAR(128) NOT NULL,
    status_code INTEGER NOT NULL,
    response JSONB NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT idempotency_key_pkey PRIMARY KEY (key)
);

-- CreateTable
CREATE TABLE outbox (
    id UUID NOT NULL,
    event VARCHAR(100) NOT NULL,
    payload JSONB NOT NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    next_try_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT outbox_pkey PRIMARY KEY (id)
);

-- CreateIndex
CREATE UNIQUE INDEX konversi_satuan_bahan_id_satuan_key ON konversi_satuan(bahan_id, satuan);

-- CreateIndex
CREATE INDEX idempotency_key_expires_at_idx ON idempotency_key(expires_at);

-- CreateIndex
CREATE INDEX outbox_status_next_try_at_idx ON outbox(status, next_try_at);

-- CreateIndex
CREATE INDEX batch_stok_status_idx ON batch_stok(status);

-- CreateIndex
CREATE INDEX impor_stok_supplier_id_nomor_nota_idx ON impor_stok(supplier_id, nomor_nota);

-- CreateIndex
CREATE INDEX mutasi_stok_menu_harian_id_idx ON mutasi_stok(menu_harian_id);

-- AddForeignKey
ALTER TABLE konversi_satuan ADD CONSTRAINT konversi_satuan_bahan_id_fkey FOREIGN KEY (bahan_id) REFERENCES bahan(id) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE mutasi_stok ADD CONSTRAINT mutasi_stok_menu_harian_id_fkey FOREIGN KEY (menu_harian_id) REFERENCES menu_harian(id) ON DELETE SET NULL ON UPDATE CASCADE;
