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
