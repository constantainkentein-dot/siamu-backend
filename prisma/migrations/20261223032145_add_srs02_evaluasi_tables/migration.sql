-- CreateEnum
CREATE TYPE tipe_hari_evaluasi AS ENUM ('KERJA', 'AKHIR_PEKAN', 'LIBUR');

-- CreateEnum
CREATE TYPE status_evaluasi AS ENUM ('BERJALAN', 'MENUNGGU_JAWABAN', 'SELESAI', 'DATA_KURANG', 'GAGAL');

-- CreateEnum
CREATE TYPE keluhan_harga AS ENUM ('TIDAK_ADA', 'SEDIKIT', 'BANYAK', 'TIDAK_TAHU');

-- CreateEnum
CREATE TYPE kendala_tambah AS ENUM ('BISA_TAMBAH', 'TERBATAS_BAHAN', 'TERBATAS_KAPASITAS', 'TIDAK_TAHU');

-- CreateEnum
CREATE TYPE status_sesi_pertanyaan AS ENUM ('DIAJUKAN', 'DIJAWAB', 'DILEWATI', 'KEDALUWARSA');

-- CreateEnum
CREATE TYPE kode_pertanyaan AS ENUM ('PORSI_SISA', 'KEHABISAN', 'JAM_HABIS', 'PEMINTA_TAK_TERLAYANI', 'KELUHAN_HARGA', 'KENDALA_TAMBAH', 'TARGET_PORSI', 'TAKARAN_BAHAN', 'CATATAN');

-- CreateEnum
CREATE TYPE jenis_saran_penyesuaian AS ENUM ('KUANTITAS', 'HARGA');

-- CreateEnum
CREATE TYPE status_saran_penyesuaian AS ENUM ('DRAF', 'DITERAPKAN', 'DIABAIKAN', 'MENUNGGU_APPROVAL', 'DITOLAK', 'KEDALUWARSA');

-- AlterTable
ALTER TABLE menu ADD COLUMN     harga_acuan_pesaing DECIMAL(14,2),
ADD COLUMN     kapasitas_porsi INTEGER,
ADD COLUMN     target_porsi_berikut INTEGER;

-- AlterTable
ALTER TABLE warung ADD COLUMN     buffer_persen INTEGER NOT NULL DEFAULT 10,
ADD COLUMN     jam_buka VARCHAR(5) NOT NULL DEFAULT '08:00',
ADD COLUMN     jam_tutup VARCHAR(5) NOT NULL DEFAULT '20:00',
ADD COLUMN     langkah_porsi INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE evaluasi_harian (
    id UUID NOT NULL,
    warung_id UUID,
    tanggal DATE NOT NULL,
    tipe_hari tipe_hari_evaluasi NOT NULL,
    status status_evaluasi NOT NULL DEFAULT 'BERJALAN',
    pemicu VARCHAR(30) NOT NULL DEFAULT 'MANUAL',
    run_id UUID,
    ringkasan TEXT,
    dibuat_pada TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT evaluasi_harian_pkey PRIMARY KEY (id)
);

-- CreateTable
CREATE TABLE evaluasi_item (
    id UUID NOT NULL,
    evaluasi_id UUID NOT NULL,
    menu_id UUID NOT NULL,
    porsi_disiapkan INTEGER NOT NULL,
    porsi_terjual INTEGER NOT NULL,
    porsi_sisa INTEGER NOT NULL,
    sell_through_persen DECIMAL(6,2) NOT NULL,
    kehabisan BOOLEAN NOT NULL DEFAULT false,
    jam_habis VARCHAR(5),
    kecepatan_habis DECIMAL(5,3),
    peminta_tak_terlayani INTEGER NOT NULL DEFAULT 0,
    keluhan_harga keluhan_harga,
    kendala_tambah kendala_tambah,

    CONSTRAINT evaluasi_item_pkey PRIMARY KEY (id)
);

-- CreateTable
CREATE TABLE sesi_pertanyaan (
    id UUID NOT NULL,
    evaluasi_id UUID,
    impor_stok_id UUID,
    run_id UUID,
    ronde INTEGER NOT NULL DEFAULT 1,
    status status_sesi_pertanyaan NOT NULL DEFAULT 'DIAJUKAN',
    pertanyaan_json JSONB NOT NULL,
    draf_json JSONB NOT NULL DEFAULT '{}',
    dibuat_pada TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    kedaluwarsa_pada TIMESTAMPTZ NOT NULL,

    CONSTRAINT sesi_pertanyaan_pkey PRIMARY KEY (id)
);

-- CreateTable
CREATE TABLE jawaban_pertanyaan (
    id UUID NOT NULL,
    sesi_id UUID NOT NULL,
    pertanyaan_id VARCHAR(80) NOT NULL,
    kode kode_pertanyaan NOT NULL,
    nilai_json JSONB NOT NULL,
    dijawab_oleh UUID,
    dibuat_pada TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT jawaban_pertanyaan_pkey PRIMARY KEY (id)
);

-- CreateTable
CREATE TABLE saran_penyesuaian (
    id UUID NOT NULL,
    evaluasi_id UUID NOT NULL,
    menu_id UUID NOT NULL,
    jenis jenis_saran_penyesuaian NOT NULL,
    nilai_lama DECIMAL(14,2) NOT NULL,
    nilai_baru DECIMAL(14,2) NOT NULL,
    satuan VARCHAR(20) NOT NULL,
    kekuatan VARCHAR(20),
    alasan TEXT NOT NULL,
    dasar_json JSONB NOT NULL,
    peringatan JSONB NOT NULL DEFAULT '[]',
    status status_saran_penyesuaian NOT NULL DEFAULT 'DRAF',
    approval_id UUID,
    dibuat_pada TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT saran_penyesuaian_pkey PRIMARY KEY (id)
);

-- CreateTable
CREATE TABLE pemantauan_harga (
    id UUID NOT NULL,
    menu_id UUID NOT NULL,
    harga_lama DECIMAL(14,2) NOT NULL,
    harga_baru DECIMAL(14,2) NOT NULL,
    mulai_tanggal DATE NOT NULL,
    avg_terjual_sebelum DECIMAL(10,2) NOT NULL,
    avg_terjual_sesudah DECIMAL(10,2),
    status VARCHAR(30) NOT NULL DEFAULT 'DIPANTAU',
    catatan TEXT,
    dibuat_pada TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT pemantauan_harga_pkey PRIMARY KEY (id)
);

-- CreateIndex
CREATE INDEX evaluasi_harian_tanggal_idx ON evaluasi_harian(tanggal);

-- CreateIndex
CREATE UNIQUE INDEX evaluasi_harian_warung_id_tanggal_key ON evaluasi_harian(warung_id, tanggal);

-- CreateIndex
CREATE UNIQUE INDEX evaluasi_item_evaluasi_id_menu_id_key ON evaluasi_item(evaluasi_id, menu_id);

-- CreateIndex
CREATE INDEX sesi_pertanyaan_evaluasi_id_idx ON sesi_pertanyaan(evaluasi_id);

-- CreateIndex
CREATE INDEX sesi_pertanyaan_impor_stok_id_idx ON sesi_pertanyaan(impor_stok_id);

-- CreateIndex
CREATE UNIQUE INDEX jawaban_pertanyaan_sesi_id_pertanyaan_id_key ON jawaban_pertanyaan(sesi_id, pertanyaan_id);

-- CreateIndex
CREATE INDEX saran_penyesuaian_evaluasi_id_idx ON saran_penyesuaian(evaluasi_id);

-- CreateIndex
CREATE INDEX saran_penyesuaian_menu_id_idx ON saran_penyesuaian(menu_id);

-- CreateIndex
CREATE INDEX pemantauan_harga_menu_id_status_idx ON pemantauan_harga(menu_id, status);

-- AddForeignKey
ALTER TABLE evaluasi_harian ADD CONSTRAINT evaluasi_harian_warung_id_fkey FOREIGN KEY (warung_id) REFERENCES warung(id) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE evaluasi_item ADD CONSTRAINT evaluasi_item_evaluasi_id_fkey FOREIGN KEY (evaluasi_id) REFERENCES evaluasi_harian(id) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE evaluasi_item ADD CONSTRAINT evaluasi_item_menu_id_fkey FOREIGN KEY (menu_id) REFERENCES menu(id) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE sesi_pertanyaan ADD CONSTRAINT sesi_pertanyaan_evaluasi_id_fkey FOREIGN KEY (evaluasi_id) REFERENCES evaluasi_harian(id) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE jawaban_pertanyaan ADD CONSTRAINT jawaban_pertanyaan_sesi_id_fkey FOREIGN KEY (sesi_id) REFERENCES sesi_pertanyaan(id) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE saran_penyesuaian ADD CONSTRAINT saran_penyesuaian_evaluasi_id_fkey FOREIGN KEY (evaluasi_id) REFERENCES evaluasi_harian(id) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE saran_penyesuaian ADD CONSTRAINT saran_penyesuaian_menu_id_fkey FOREIGN KEY (menu_id) REFERENCES menu(id) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE pemantauan_harga ADD CONSTRAINT pemantauan_harga_menu_id_fkey FOREIGN KEY (menu_id) REFERENCES menu(id) ON DELETE CASCADE ON UPDATE CASCADE;
