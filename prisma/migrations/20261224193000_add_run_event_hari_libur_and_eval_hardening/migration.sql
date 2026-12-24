-- AlterTable
ALTER TABLE "agent_run" ADD COLUMN     "input_tokens" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "model" VARCHAR(120),
ADD COLUMN     "output_tokens" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "simulasi" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "total_tokens" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "tujuan" VARCHAR(40) NOT NULL DEFAULT 'SUSUN_MENU';

-- AlterTable
ALTER TABLE "evaluasi_harian" ADD COLUMN     "ronde" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "simulasi" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "versi" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "jawaban_pertanyaan" ADD COLUMN     "status" VARCHAR(20) NOT NULL DEFAULT 'DIJAWAB';

-- AlterTable
ALTER TABLE "sesi_pertanyaan" ADD COLUMN     "maks_ronde" INTEGER NOT NULL DEFAULT 2,
ADD COLUMN     "versi" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "tool_call_log" ADD COLUMN     "input_tokens" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "output_tokens" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "total_tokens" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "run_event" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "event" VARCHAR(60) NOT NULL,
    "data" JSONB NOT NULL,
    "dibuat_pada" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "run_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hari_libur" (
    "tanggal" DATE NOT NULL,
    "nama" VARCHAR(150) NOT NULL,
    "nasional" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "hari_libur_pkey" PRIMARY KEY ("tanggal")
);

-- CreateIndex
CREATE INDEX "run_event_run_id_seq_idx" ON "run_event"("run_id", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "run_event_run_id_seq_key" ON "run_event"("run_id", "seq");

-- Partial unique index: maks 1 run aktif per warung (FR-EVL-07)
CREATE UNIQUE INDEX IF NOT EXISTS "uniq_agent_run_aktif_per_warung"
ON "agent_run" ("warung_id")
WHERE "warung_id" IS NOT NULL AND "status" IN ('berjalan', 'BERJALAN', 'MENUNGGU_JAWABAN');

-- AddForeignKey
ALTER TABLE "run_event" ADD CONSTRAINT "run_event_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "agent_run"("id") ON DELETE CASCADE ON UPDATE CASCADE;
