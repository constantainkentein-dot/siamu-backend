import { z } from 'zod';

export const registerSchema = z.object({
  nama: z.string().trim().min(2, 'Nama minimal 2 karakter').max(120),
  email: z.string().trim().toLowerCase().email('Format email tidak valid').max(180),
  password: z
    .string()
    .min(8, 'Password minimal 8 karakter')
    .max(128, 'Password maksimal 128 karakter'),
  kontak: z.string().trim().max(120).optional(),
  namaWarung: z.string().trim().min(2, 'Nama warung minimal 2 karakter').max(150).optional(),
  alamatWarung: z.string().trim().max(300).optional(),
});

export type RegisterDto = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Format email tidak valid'),
  password: z.string().min(1, 'Password wajib diisi').max(128),
});

export type LoginDto = z.infer<typeof loginSchema>;

export const refreshSchema = z.object({
  refreshToken: z.string().min(1, 'Refresh token wajib diisi'),
});

export type RefreshDto = z.infer<typeof refreshSchema>;

export const logoutSchema = z.object({
  refreshToken: z.string().min(1).optional(),
  all: z.boolean().optional(),
});

export type LogoutDto = z.infer<typeof logoutSchema>;

export const createUserSchema = z.object({
  nama: z.string().trim().min(2, 'Nama minimal 2 karakter').max(120),
  email: z.string().trim().toLowerCase().email('Format email tidak valid').max(180),
  password: z
    .string()
    .min(8, 'Password minimal 8 karakter')
    .max(128, 'Password maksimal 128 karakter'),
  peran: z.enum(['pemilik', 'staf']).default('staf'),
  kontak: z.string().trim().max(120).optional(),
});

export type CreateUserDto = z.infer<typeof createUserSchema>;

export const updateUserSchema = z.object({
  nama: z.string().trim().min(2, 'Nama minimal 2 karakter').max(120).optional(),
  kontak: z.string().trim().max(120).nullable().optional(),
  password: z
    .string()
    .min(8, 'Password minimal 8 karakter')
    .max(128, 'Password maksimal 128 karakter')
    .optional(),
  aktif: z.boolean().optional(),
});

export type UpdateUserDto = z.infer<typeof updateUserSchema>;

export const updateUserStatusSchema = z.object({
  aktif: z.boolean(),
});

export type UpdateUserStatusDto = z.infer<typeof updateUserStatusSchema>;
