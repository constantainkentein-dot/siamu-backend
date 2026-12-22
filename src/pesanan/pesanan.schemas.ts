import { z } from 'zod';

export const createPesananDraftSchema = z.object({
  supplierId: z.string().uuid(),
  usulanRestockId: z.string().uuid().optional(),
  items: z
    .array(
      z.object({
        bahanId: z.string().uuid(),
        qty: z.number().positive(),
        satuan: z.string().trim().min(1).max(60),
        hargaSatuan: z.number().min(0),
      }),
    )
    .min(1),
});

export type CreatePesananDraftDto = z.infer<typeof createPesananDraftSchema>;

export const editPesananSchema = z.object({
  items: z
    .array(
      z.object({
        bahanId: z.string().uuid(),
        qty: z.number().positive(),
        satuan: z.string().trim().min(1).max(60),
        hargaSatuan: z.number().min(0),
      }),
    )
    .min(1),
});

export type EditPesananDto = z.infer<typeof editPesananSchema>;

export const ajukanPesananApprovalSchema = z.object({
  overrideMinOrder: z.boolean().optional(),
});

export type AjukanPesananApprovalDto = z.infer<
  typeof ajukanPesananApprovalSchema
>;

export const penerimaanPesananSchema = z.object({
  nomorNota: z.string().trim().max(100).optional(),
  items: z
    .array(
      z.object({
        bahanId: z.string().uuid(),
        qty: z.number().positive(),
        satuan: z.string().trim().min(1),
        hargaTotal: z.number().min(0),
        tglKedaluwarsa: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      }),
    )
    .optional(),
});

export type PenerimaanPesananDto = z.infer<typeof penerimaanPesananSchema>;
