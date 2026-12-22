import { z } from 'zod';

export const decideApprovalSchema = z.object({
  putusan: z.enum(['setujui', 'tolak', 'revisi']),
  catatan: z.string().trim().max(500).optional(),
});

export type DecideApprovalDto = z.infer<typeof decideApprovalSchema>;
