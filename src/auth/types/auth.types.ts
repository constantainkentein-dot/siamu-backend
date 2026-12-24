import { PeranPengguna } from '../../generated/prisma/enums.js';

export interface JwtPayload {
  sub: string;
  email: string;
  peran: PeranPengguna;
  warungId?: string | null;
  type: 'access';
}

export interface AuthenticatedUser {
  id: string;
  warungId?: string | null;
  nama: string;
  email: string;
  peran: PeranPengguna;
  kontak: string | null;
  aktif: boolean;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: string;
}

export interface AuthResponse {
  user: AuthenticatedUser;
  tokens: AuthTokens;
}
