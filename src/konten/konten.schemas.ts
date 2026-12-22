import { z } from 'zod';

export const createKontenMenuSchema = z.object({
  menuHarianId: z.string().uuid(),
  kanal: z.enum(['wa', 'story']),
  gaya: z.string().trim().min(1).max(60).default('santai'),
  teks: z.string().trim().min(1),
});

export type CreateKontenMenuDto = z.infer<typeof createKontenMenuSchema>;
