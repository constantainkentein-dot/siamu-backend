-- AlterTable
ALTER TABLE agent_run ADD COLUMN     warung_id UUID;

-- AlterTable
ALTER TABLE approval ADD COLUMN     warung_id UUID;

-- AlterTable
ALTER TABLE bahan ADD COLUMN     warung_id UUID;

-- AlterTable
ALTER TABLE menu ADD COLUMN     warung_id UUID;

-- AlterTable
ALTER TABLE menu_harian ADD COLUMN     warung_id UUID;

-- AlterTable
ALTER TABLE pengguna ADD COLUMN     warung_id UUID;

-- AlterTable
ALTER TABLE pesanan ADD COLUMN     warung_id UUID;

-- AlterTable
ALTER TABLE supplier ADD COLUMN     warung_id UUID;

-- CreateTable
CREATE TABLE warung (
    id UUID NOT NULL,
    nama VARCHAR(150) NOT NULL,
    alamat TEXT,
    kontak VARCHAR(120),
    aktif BOOLEAN NOT NULL DEFAULT true,
    dibuat_pada TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT warung_pkey PRIMARY KEY (id)
);

-- CreateTable
CREATE TABLE audit_log (
    id UUID NOT NULL,
    seq SERIAL NOT NULL,
    warung_id UUID,
    actor_type VARCHAR(20) NOT NULL,
    actor_id UUID,
    run_id UUID,
    aksi VARCHAR(100) NOT NULL,
    entitas VARCHAR(60) NOT NULL,
    entitas_id UUID,
    detail JSONB NOT NULL,
    hash_sebelumnya VARCHAR(64) NOT NULL,
    hash VARCHAR(64) NOT NULL,
    dibuat_pada TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT audit_log_pkey PRIMARY KEY (id)
);

-- CreateTable
CREATE TABLE rejected_payload (
    id UUID NOT NULL,
    payload_hash VARCHAR(128) NOT NULL,
    approval_id UUID,
    alasan TEXT,
    dibuat_pada TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT rejected_payload_pkey PRIMARY KEY (id)
);

-- CreateIndex
CREATE UNIQUE INDEX audit_log_seq_key ON audit_log(seq);

-- CreateIndex
CREATE UNIQUE INDEX audit_log_hash_key ON audit_log(hash);

-- CreateIndex
CREATE INDEX audit_log_warung_id_seq_idx ON audit_log(warung_id, seq);

-- CreateIndex
CREATE INDEX audit_log_entitas_entitas_id_idx ON audit_log(entitas, entitas_id);

-- CreateIndex
CREATE UNIQUE INDEX rejected_payload_payload_hash_key ON rejected_payload(payload_hash);

-- CreateIndex
CREATE INDEX agent_run_warung_id_idx ON agent_run(warung_id);

-- CreateIndex
CREATE INDEX approval_warung_id_idx ON approval(warung_id);

-- CreateIndex
CREATE INDEX bahan_warung_id_idx ON bahan(warung_id);

-- CreateIndex
CREATE INDEX menu_warung_id_idx ON menu(warung_id);

-- CreateIndex
CREATE INDEX menu_harian_warung_id_idx ON menu_harian(warung_id);

-- CreateIndex
CREATE INDEX pengguna_warung_id_idx ON pengguna(warung_id);

-- CreateIndex
CREATE INDEX pesanan_warung_id_idx ON pesanan(warung_id);

-- CreateIndex
CREATE INDEX supplier_warung_id_idx ON supplier(warung_id);

-- AddForeignKey
ALTER TABLE pengguna ADD CONSTRAINT pengguna_warung_id_fkey FOREIGN KEY (warung_id) REFERENCES warung(id) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE bahan ADD CONSTRAINT bahan_warung_id_fkey FOREIGN KEY (warung_id) REFERENCES warung(id) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE supplier ADD CONSTRAINT supplier_warung_id_fkey FOREIGN KEY (warung_id) REFERENCES warung(id) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE menu ADD CONSTRAINT menu_warung_id_fkey FOREIGN KEY (warung_id) REFERENCES warung(id) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE menu_harian ADD CONSTRAINT menu_harian_warung_id_fkey FOREIGN KEY (warung_id) REFERENCES warung(id) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE pesanan ADD CONSTRAINT pesanan_warung_id_fkey FOREIGN KEY (warung_id) REFERENCES warung(id) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE approval ADD CONSTRAINT approval_warung_id_fkey FOREIGN KEY (warung_id) REFERENCES warung(id) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE agent_run ADD CONSTRAINT agent_run_warung_id_fkey FOREIGN KEY (warung_id) REFERENCES warung(id) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE audit_log ADD CONSTRAINT audit_log_warung_id_fkey FOREIGN KEY (warung_id) REFERENCES warung(id) ON DELETE SET NULL ON UPDATE CASCADE;
