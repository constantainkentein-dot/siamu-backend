import { z } from 'zod';

export const updateSettingsSchema = z.record(z.string().min(1).max(100), z.unknown());

export type UpdateSettingsDto = z.infer<typeof updateSettingsSchema>;
