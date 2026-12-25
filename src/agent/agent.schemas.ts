import { z } from 'zod';

export const startAgentRunSchema = z.object({
  tanggal: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  tujuan: z.string().trim().min(1).max(300).default('Susun menu besok'),
  targetPorsi: z.number().int().positive().max(500).optional(),
  catatan: z.string().trim().max(1000).optional(),
  mode: z.enum(['llm', 'aturan']).default('llm'),
  interaktif: z.boolean().default(true),
  modeDemo: z.boolean().default(false),
  fallbackOnLlmError: z.boolean().default(true),
  async: z.boolean().default(false),
});

export type StartAgentRunDto = z.infer<typeof startAgentRunSchema>;

const jawabanRunNilaiSchema = z.union([
  z.string().max(200),
  z.number().finite(),
  z.boolean(),
  z.array(z.string().max(100)).min(1).max(20),
]);

export const jawabanRunItemSchema = z.discriminatedUnion('status', [
  z.object({
    pertanyaanId: z.string().trim().min(1).max(80),
    status: z.literal('DIJAWAB'),
    nilai: jawabanRunNilaiSchema,
  }),
  z.object({
    pertanyaanId: z.string().trim().min(1).max(80),
    status: z.literal('TIDAK_TAHU'),
  }),
  z.object({
    pertanyaanId: z.string().trim().min(1).max(80),
    status: z.literal('LEWATI'),
  }),
]);

export const jawabAgentRunSchema = z.object({
  versi: z.number().int().positive().optional(),
  jawaban: z.array(jawabanRunItemSchema).min(1).max(10),
});

export type JawabAgentRunDto = z.infer<typeof jawabAgentRunSchema>;

export const applyAgentRunPlanSchema = z.object({
  tanggal: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  targetPorsi: z.number().int().min(1).max(500).optional(),
  hargaJualRp: z.number().positive().max(1_000_000).optional(),
});

export type ApplyAgentRunPlanDto = z.infer<typeof applyAgentRunPlanSchema>;

export const extractNotaSchema = z.object({
  rawText: z.string().trim().min(1).max(20_000),
  fileUrl: z.string().trim().max(500).optional(),
  supplierId: z.string().uuid().optional(),
  nomorNota: z.string().trim().max(100).optional(),
  tglNota: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

export type ExtractNotaDto = z.infer<typeof extractNotaSchema>;

export const webResearchSchema = z.object({
  query: z.string().trim().min(3).max(240),
  fokus: z
    .enum(['harga_pasar', 'pesaing', 'resep_tren', 'umum'])
    .default('umum'),
  url: z.string().trim().url().optional(),
  modeDemo: z.boolean().default(false),
});

export type WebResearchDto = z.infer<typeof webResearchSchema>;

export const generateRecipeSchema = z.object({
  tema: z.string().trim().max(160).optional(),
  prioritasFefo: z.boolean().default(true),
  jumlahPorsiResep: z.number().int().min(1).max(100).default(10),
  targetMarginPct: z.number().min(0).max(99.9).optional(),
  gunakanRisetWeb: z.boolean().default(false),
  modeDemo: z.boolean().default(false),
});

export type GenerateRecipeDto = z.infer<typeof generateRecipeSchema>;

export const generateCookingStepsSchema = z.object({
  catatan: z.string().trim().max(300).optional(),
  modeDemo: z.boolean().default(false),
});

export type GenerateCookingStepsDto = z.infer<typeof generateCookingStepsSchema>;

export const generateMenuPhotoSchema = z.object({
  gayaFoto: z
    .enum(['warung_modern', 'studio_cerah', 'flat_lay'])
    .default('warung_modern'),
  catatanVisual: z.string().trim().max(160).optional(),
  selectedImageUrl: z.string().trim().url().optional(),
  queryGambar: z.string().trim().max(120).optional(),
  async: z.boolean().default(false),
  modeDemo: z.boolean().default(false),
});

export type GenerateMenuPhotoDto = z.infer<typeof generateMenuPhotoSchema>;
