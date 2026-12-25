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
  'FOKUS_MENU',
  'MODAL_PER_PORSI',
  'BAHAN_UTAMA',
  'TARGET_MARGIN',
  'HARGA_BAHAN_BELI',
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
  skala?: {
    min: number;
    maks: number;
    labelMin?: string;
    labelMaks?: string;
    labels?: Record<number, string>;
  };
  teksPendek?: { maxLength: number; placeholder?: string };
  bawaan?: string | number | boolean | string[] | null;
}

export const nilaiJawabanTerisiSchema = z.union([
  z.string().max(140),
  z.number().finite(),
  z.boolean(),
  z.array(z.string().max(80)).max(6),
]);

export const nilaiJawabanSchema = z.union([nilaiJawabanTerisiSchema, z.null()]);

export type NilaiJawabanTerisi = z.infer<typeof nilaiJawabanTerisiSchema>;
export type NilaiJawaban = z.infer<typeof nilaiJawabanSchema>;
export type StatusJawabanItem = 'DIJAWAB' | 'TIDAK_TAHU' | 'LEWATI';

export const jawabanItemDiscriminatedSchema = z.discriminatedUnion('status', [
  z.object({
    pertanyaanId: z.string().min(1).max(80),
    status: z.literal('DIJAWAB'),
    nilai: nilaiJawabanTerisiSchema,
  }),
  z.object({
    pertanyaanId: z.string().min(1).max(80),
    status: z.literal('TIDAK_TAHU'),
  }),
  z.object({
    pertanyaanId: z.string().min(1).max(80),
    status: z.literal('LEWATI'),
  }),
]);

export const jawabanItemLegacySchema = z.object({
  pertanyaanId: z.string().min(1).max(80),
  nilai: nilaiJawabanSchema,
});

export const jawabSesiSchema = z.object({
  versi: z.number().int().positive().optional(),
  jawaban: z
    .array(z.union([jawabanItemDiscriminatedSchema, jawabanItemLegacySchema]))
    .min(1)
    .max(5),
});

export type JawabSesiDto = z.infer<typeof jawabSesiSchema>;

export type NormalizedJawabanItem =
  | { pertanyaanId: string; status: 'DIJAWAB'; nilai: NilaiJawabanTerisi }
  | { pertanyaanId: string; status: 'TIDAK_TAHU'; nilai: null }
  | { pertanyaanId: string; status: 'LEWATI'; nilai: null };

export function normalizeJawabanItems(
  items: JawabSesiDto['jawaban'],
): NormalizedJawabanItem[] {
  return items.map((item) => {
    if ('status' in item) {
      if (item.status === 'DIJAWAB') {
        return {
          pertanyaanId: item.pertanyaanId,
          status: 'DIJAWAB',
          nilai: item.nilai,
        };
      }
      return {
        pertanyaanId: item.pertanyaanId,
        status: item.status,
        nilai: null,
      };
    }
    if (item.nilai === null) {
      return {
        pertanyaanId: item.pertanyaanId,
        status: 'LEWATI',
        nilai: null,
      };
    }
    return {
      pertanyaanId: item.pertanyaanId,
      status: 'DIJAWAB',
      nilai: item.nilai,
    };
  });
}
