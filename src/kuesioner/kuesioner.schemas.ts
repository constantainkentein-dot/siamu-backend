import { z } from 'zod';

export const TIPE_PERTANYAAN = [
  'PILIHAN_TUNGGAL',
  'PILIHAN_GANDA',
  'ANGKA',
  'YA_TIDAK',
  'WAKTU',
  'SKALA',
  'TEKS_PENDEK',
] as const;

export type TipePertanyaan = (typeof TIPE_PERTANYAAN)[number];

export const KODE_PERTANYAAN = [
  'PORSI_SISA',
  'KEHABISAN',
  'JAM_HABIS',
  'PEMINTA_TAK_TERLAYANI',
  'KELUHAN_HARGA',
  'KENDALA_TAMBAH',
  'TARGET_PORSI',
  'TAKARAN_BAHAN',
  'CATATAN',
] as const;

export type KodePertanyaanType = (typeof KODE_PERTANYAAN)[number];

export interface OpsiPertanyaan {
  nilai: string;
  label: string;
}

export interface PertanyaanItem {
  id: string;
  kode: KodePertanyaanType;
  tipe: TipePertanyaan;
  teks: string;
  alasan: string;
  wajib: boolean;
  peran: 'SEMUA' | 'PEMILIK';
  resepId?: string;
  bahanId?: string;
  opsi?: OpsiPertanyaan[];
  angka?: { min: number; maks: number; langkah: number; satuan?: string };
  waktu?: { min: string; maks: string };
  bawaan?: string | number | boolean | string[] | null;
}

export const nilaiJawabanSchema = z.union([
  z.string().max(140),
  z.number(),
  z.boolean(),
  z.array(z.string().max(80)).max(6),
  z.null(),
]);

export type NilaiJawaban = z.infer<typeof nilaiJawabanSchema>;

export const jawabSesiSchema = z.object({
  jawaban: z
    .array(
      z.object({
        pertanyaanId: z.string().min(1).max(80),
        nilai: nilaiJawabanSchema,
      }),
    )
    .min(1)
    .max(5),
});

export type JawabSesiDto = z.infer<typeof jawabSesiSchema>;
