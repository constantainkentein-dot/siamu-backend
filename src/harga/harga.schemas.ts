import { z } from 'zod';

export const createPermintaanUbahHargaSchema = z.object({
  menuId: z.string().uuid(),
  hargaBaru: z.number().positive(),
  alasan: z.string().trim().min(1).max(500).optional(),
  overrideBatas: z.boolean().optional(),
});

export type CreatePermintaanUbahHargaDto = z.infer<
  typeof createPermintaanUbahHargaSchema
>;
