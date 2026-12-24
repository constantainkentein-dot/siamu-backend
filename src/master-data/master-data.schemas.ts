import { z } from 'zod';

export const createBahanSchema = z.object({
  nama: z.string().trim().min(1).max(150),
  kategori: z.string().trim().max(80).optional(),
  satuanDasar: z.enum(['gram', 'ml', 'pcs']),
  stokMinimum: z.number().min(0).default(0),
  umurSimpanDefaultHari: z.number().int().positive().optional(),
});

export const updateBahanSchema = z.object({
  nama: z.string().trim().min(1).max(150).optional(),
  kategori: z.string().trim().max(80).nullable().optional(),
  stokMinimum: z.number().min(0).optional(),
  umurSimpanDefaultHari: z.number().int().positive().nullable().optional(),
  aktif: z.boolean().optional(),
});

export const addAliasSchema = z.object({
  alias: z.string().trim().min(1).max(150),
});

export const addKonversiSchema = z.object({
  satuan: z.string().trim().min(1).max(60),
  faktorKeDasar: z.number().positive(),
});

export const langkahMasakItemSchema = z.object({
  langkahKe: z.number().int().positive(),
  judul: z.string().trim().min(1).max(120),
  instruksi: z.string().trim().min(1).max(600),
  durasiMenit: z.number().int().min(0).max(1440).optional(),
  tips: z.string().trim().max(240).optional(),
});

export type LangkahMasakItem = z.infer<typeof langkahMasakItemSchema>;

export const createMenuSchema = z.object({
  nama: z.string().trim().min(1).max(150),
  kategori: z.string().trim().max(80).optional(),
  deskripsi: z.string().trim().max(1000).optional(),
  fotoUrl: z.string().trim().max(500).optional(),
  estimasiMenit: z.number().int().positive().max(1440).optional(),
  langkahMasak: z.array(langkahMasakItemSchema).max(20).optional(),
  jumlahPorsiResep: z.number().int().positive().default(1),
  hargaJual: z.number().positive(),
  targetMarginPct: z.number().min(0).max(99.9).default(0),
});

export const updateMenuSchema = z.object({
  nama: z.string().trim().min(1).max(150).optional(),
  kategori: z.string().trim().max(80).nullable().optional(),
  deskripsi: z.string().trim().max(1000).nullable().optional(),
  fotoUrl: z.string().trim().max(500).nullable().optional(),
  estimasiMenit: z.number().int().positive().max(1440).nullable().optional(),
  langkahMasak: z.array(langkahMasakItemSchema).max(20).nullable().optional(),
  jumlahPorsiResep: z.number().int().positive().optional(),
  hargaJual: z.number().positive().optional(),
  targetMarginPct: z.number().min(0).max(99.9).optional(),
  aktif: z.boolean().optional(),
});

export const upsertResepSchema = z.object({
  items: z
    .array(
      z.object({
        bahanId: z.string().uuid(),
        qty: z.number().positive(),
        satuanDasar: z.enum(['gram', 'ml', 'pcs']),
        susutPct: z.number().min(0).max(100).default(0),
      }),
    )
    .min(1),
});

export const createSupplierSchema = z.object({
  nama: z.string().trim().min(1).max(150),
  kontakWa: z.string().trim().max(60).optional(),
  leadTimeHari: z.number().int().min(0).default(0),
  minimumOrder: z.number().min(0).default(0),
  biayaKirim: z.number().min(0).default(0),
});

export const updateSupplierSchema = z.object({
  nama: z.string().trim().min(1).max(150).optional(),
  kontakWa: z.string().trim().max(60).nullable().optional(),
  leadTimeHari: z.number().int().min(0).optional(),
  minimumOrder: z.number().min(0).optional(),
  biayaKirim: z.number().min(0).optional(),
  aktif: z.boolean().optional(),
});

export const addHargaSupplierSchema = z.object({
  bahanId: z.string().uuid(),
  harga: z.number().min(0),
  satuanKemasan: z.string().trim().min(1).max(60),
  isiKemasanSatuanDasar: z.number().positive(),
  berlakuDari: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  sumber: z.string().trim().max(80).optional(),
});
