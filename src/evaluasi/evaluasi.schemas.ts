import { z } from 'zod';

export const mulaiEvaluasiSchema = z.object({
  tanggal: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  pemicu: z.enum(['MANUAL', 'AKHIR_HARI', 'SETELAH_NOTA']).default('MANUAL'),
  tipeHari: z.enum(['KERJA', 'AKHIR_PEKAN', 'LIBUR']).optional(),
  modeDemo: z.boolean().optional(),
  sourceAgentRunId: z.string().uuid().optional(),
  catatanPemilik: z.string().trim().max(400).optional(),
});

export type MulaiEvaluasiDto = z.infer<typeof mulaiEvaluasiSchema>;

export const updateWarungEvalSettingsSchema = z.object({
  jamBuka: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  jamTutup: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  langkahPorsi: z.number().int().min(1).max(20).optional(),
  bufferPersen: z.number().int().min(0).max(50).optional(),
});

export type UpdateWarungEvalSettingsDto = z.infer<
  typeof updateWarungEvalSettingsSchema
>;
