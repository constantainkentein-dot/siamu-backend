import { z } from 'zod';

export const hitungRestockSchema = z.object({
  menuHarianId: z.string().uuid(),
  tglDibutuhkan: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export type HitungRestockDto = z.infer<typeof hitungRestockSchema>;
