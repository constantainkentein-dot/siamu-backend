import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuthenticatedUser, JwtPayload } from '../types/auth.types.js';

export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error(
      'JWT_SECRET environment variable must be set and at least 32 characters long',
    );
  }
  return secret;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private readonly prisma: PrismaService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: getJwtSecret(),
    });
  }

  async validate(payload: JwtPayload): Promise<AuthenticatedUser> {
    if (payload.type !== 'access' || !payload.sub) {
      throw new UnauthorizedException('Token tidak valid');
    }

    const user = await this.prisma.pengguna.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        warungId: true,
        nama: true,
        email: true,
        peran: true,
        kontak: true,
        aktif: true,
      },
    });

    if (!user || !user.aktif || !user.email) {
      throw new UnauthorizedException('Akun tidak ditemukan atau tidak aktif');
    }

    return {
      id: user.id,
      warungId: user.warungId ?? null,
      nama: user.nama,
      email: user.email,
      peran: user.peran,
      kontak: user.kontak,
      aktif: user.aktif,
    };
  }
}
