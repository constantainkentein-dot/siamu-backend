import { z } from 'zod';

export const imporRowInputSchema = z.object({
  rowId: z.string().optional(),
  namaBahan: z.string().trim().min(1),
  bahanId: z.string().uuid().optional(),
  qty: z.number().positive(),
  satuan: z.string().trim().min(1),
  hargaTotal: z.number().min(0),
  tglMasuk: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  tglKedaluwarsa: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  confidence: z.number().min(0).max(1).optional(),
  rawText: z.string().optional(),
});

export const createImporStokSchema = z.object({
  tipe: z.enum(['manual', 'csv', 'foto_nota']),
  fileUrl: z.string().trim().max(500).optional(),
  nomorNota: z.string().trim().max(100).optional(),
  supplierId: z.string().uuid().optional(),
  totalNota: z.number().min(0).optional(),
  tglNota: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  csvText: z.string().max(2 * 1024 * 1024).optional(),
  rows: z.array(imporRowInputSchema).max(5000).optional(),
});

export const updateImporRowSchema = z.object({
  namaBahan: z.string().trim().min(1).optional(),
  bahanId: z.string().uuid().optional(),
  qty: z.number().positive().optional(),
  satuan: z.string().trim().min(1).optional(),
  hargaTotal: z.number().min(0).optional(),
  tglMasuk: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  tglKedaluwarsa: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  accepted: z.boolean().optional(),
});

export const konfirmasiImporSchema = z.object({
  overrideDuplicate: z.boolean().optional(),
});

export const createMutasiSchema = z.object({
  batchId: z.string().uuid(),
  tipe: z.enum(['pakai', 'buang', 'koreksi']),
  qty: z.number().refine((v) => v !== 0, 'Qty tidak boleh 0'),
  alasan: z.string().trim().min(1).optional(),
});

export const buangKedaluwarsaSchema = z.object({
  batchIds: z.array(z.string().uuid()).min(1),
  alasan: z.string().trim().min(1).optional(),
});
