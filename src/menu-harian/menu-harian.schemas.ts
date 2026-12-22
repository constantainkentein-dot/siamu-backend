import { z } from 'zod';

export const saranMenuSchema = z.object({
  tanggal: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  jumlahItem: z.number().int().positive().max(20).optional(),
  ambangHari: z.number().int().min(0).max(30).optional(),
});

export type SaranMenuDto = z.infer<typeof saranMenuSchema>;

export const createMenuHarianSchema = z.object({
  tanggal: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  alasanStrategi: z.string().trim().optional(),
  items: z
    .array(
      z.object({
        menuId: z.string().uuid(),
        targetPorsi: z.number().int().positive(),
      }),
    )
    .optional(),
});

export type CreateMenuHarianDto = z.infer<typeof createMenuHarianSchema>;

export const patchMenuHarianItemSchema = z.object({
  items: z
    .array(
      z.object({
        menuId: z.string().uuid(),
        targetPorsi: z.number().int().positive(),
      }),
    )
    .min(1),
});

export type PatchMenuHarianItemDto = z.infer<typeof patchMenuHarianItemSchema>;

export const realisasiMenuHarianSchema = z.object({
  items: z
    .array(
      z.object({
        menuId: z.string().uuid(),
        porsiTerjual: z.number().int().positive(),
      }),
    )
    .min(1),
  allowPartial: z.boolean().optional(),
});

export type RealisasiMenuHarianDto = z.infer<typeof realisasiMenuHarianSchema>;
