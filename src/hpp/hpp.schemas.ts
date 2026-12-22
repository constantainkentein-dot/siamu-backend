import { z } from 'zod';

export const hitungHppSchema = z.object({
  menuIds: z.array(z.string().uuid()).min(1),
  metode: z.enum(['FEFO_BATCH', 'WEIGHTED_AVG', 'LAST_PURCHASE']).optional(),
  allowIncomplete: z.boolean().optional(),
  persistSnapshot: z.boolean().optional().default(true),
});

export type HitungHppDto = z.infer<typeof hitungHppSchema>;
