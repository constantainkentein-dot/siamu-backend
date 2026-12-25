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
  modeDemo: z.boolean().default(false),
  fallbackOnLlmError: z.boolean().default(true),
  async: z.boolean().default(false),
});

export type StartAgentRunDto = z.infer<typeof startAgentRunSchema>;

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
