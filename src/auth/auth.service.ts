import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ReadCacheService } from '../common/cache/read-cache.service.js';
import { PeranPengguna } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  CreateUserDto,
  LoginDto,
  LogoutDto,
  RefreshDto,
  RegisterDto,
  UpdateUserDto,
  UpdateUserStatusDto,
} from './dto/auth.schemas.js';
import {
  AuthenticatedUser,
  AuthResponse,
  AuthTokens,
  JwtPayload,
} from './types/auth.types.js';
import {
  generateRefreshToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from './utils/password.util.js';

export interface RequestMeta {
  userAgent?: string;
  ipAddress?: string;
}

@Injectable()
export class AuthService {
  private readonly accessExpiresIn =
    process.env.JWT_ACCESS_EXPIRES_IN || '15m';
  private readonly refreshExpiresDays = Number(
    process.env.JWT_REFRESH_EXPIRES_DAYS || 7,
  );

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    @Optional() private readonly readCache?: ReadCacheService,
  ) {}

  async register(
    dto: RegisterDto,
    meta: RequestMeta = {},
  ): Promise<AuthResponse> {
    const existing = await this.prisma.pengguna.findUnique({
      where: { email: dto.email },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException('Email sudah terdaftar');
    }

    const passwordHash = await hashPassword(dto.password);

    const user = await this.prisma.$transaction(async (tx) => {
      const warung = await tx.warung.create({
        data: {
          nama: dto.namaWarung?.trim() || `Warung ${dto.nama}`,
          alamat: dto.alamatWarung?.trim() || null,
          kontak: dto.kontak ?? null,
        },
        select: { id: true },
      });

      return tx.pengguna.create({
        data: {
          warungId: warung.id,
          nama: dto.nama,
          email: dto.email,
          passwordHash,
          peran: PeranPengguna.pemilik,
          kontak: dto.kontak ?? null,
          aktif: true,
        },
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
    });

    const authUser = this.toAuthenticatedUser(user);
    const tokens = await this.issueTokens(authUser, meta);

    return { user: authUser, tokens };
  }

  async login(dto: LoginDto, meta: RequestMeta = {}): Promise<AuthResponse> {
    const user = await this.prisma.pengguna.findUnique({
      where: { email: dto.email },
      select: {
        id: true,
        warungId: true,
        nama: true,
        email: true,
        passwordHash: true,
        peran: true,
        kontak: true,
        aktif: true,
      },
    });

    if (!user || !user.passwordHash || !user.email) {
      throw new UnauthorizedException('Email atau password salah');
    }

    const passwordValid = await verifyPassword(dto.password, user.passwordHash);
    if (!passwordValid) {
      throw new UnauthorizedException('Email atau password salah');
    }

    if (!user.aktif) {
      throw new UnauthorizedException('Akun tidak aktif');
    }

    const authUser = this.toAuthenticatedUser(user);
    const tokens = await this.issueTokens(authUser, meta);

    return { user: authUser, tokens };
  }

  async refresh(
    dto: RefreshDto,
    meta: RequestMeta = {},
  ): Promise<AuthResponse> {
    const tokenHash = hashToken(dto.refreshToken);

    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: {
        pengguna: {
          select: {
            id: true,
            warungId: true,
            nama: true,
            email: true,
            peran: true,
            kontak: true,
            aktif: true,
          },
        },
      },
    });

    if (!existing) {
      throw new UnauthorizedException('Refresh token tidak valid');
    }

    if (existing.revokedAt !== null) {
      await this.prisma.refreshToken.updateMany({
        where: { penggunaId: existing.penggunaId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new UnauthorizedException(
        'Refresh token telah digunakan atau dicabut',
      );
    }

    if (existing.expiresAt <= new Date()) {
      throw new UnauthorizedException('Refresh token kedaluwarsa');
    }

    if (!existing.pengguna.aktif || !existing.pengguna.email) {
      throw new UnauthorizedException('Akun tidak aktif');
    }

    const authUser = this.toAuthenticatedUser(existing.pengguna);
    const newRefreshRaw = generateRefreshToken();
    const newRefreshHash = hashToken(newRefreshRaw);
    const expiresAt = this.computeRefreshExpiry();

    await this.prisma.$transaction(async (tx) => {
      const created = await tx.refreshToken.create({
        data: {
          penggunaId: authUser.id,
          tokenHash: newRefreshHash,
          expiresAt,
          userAgent: meta.userAgent?.slice(0, 255) ?? null,
          ipAddress: meta.ipAddress?.slice(0, 64) ?? null,
        },
        select: { id: true },
      });

      await tx.refreshToken.update({
        where: { id: existing.id },
        data: {
          revokedAt: new Date(),
          replacedById: created.id,
        },
      });
    });

    const accessToken = await this.signAccessToken(authUser);

    return {
      user: authUser,
      tokens: {
        accessToken,
        refreshToken: newRefreshRaw,
        expiresIn: this.accessExpiresIn,
      },
    };
  }

  async logout(dto: LogoutDto, userId: string): Promise<{ success: true }> {
    if (dto.all) {
      await this.prisma.refreshToken.updateMany({
        where: { penggunaId: userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      this.readCache?.invalidateUser(userId);
      return { success: true };
    }

    if (dto.refreshToken) {
      const tokenHash = hashToken(dto.refreshToken);
      await this.prisma.refreshToken.updateMany({
        where: { tokenHash, penggunaId: userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    this.readCache?.invalidateUser(userId);
    return { success: true };
  }

  async getMe(userId: string): Promise<AuthenticatedUser> {
    const user = await this.prisma.pengguna.findUnique({
      where: { id: userId },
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

    if (!user || !user.email) {
      throw new NotFoundException('Pengguna tidak ditemukan');
    }

    return this.toAuthenticatedUser(user);
  }

  async listUsers(
    actor: AuthenticatedUser,
    peranFilter?: PeranPengguna,
  ): Promise<AuthenticatedUser[]> {
    const warungId = await this.ensureOwnerWarungId(actor);
    const rows = await this.prisma.pengguna.findMany({
      where: {
        warungId,
        ...(peranFilter ? { peran: peranFilter } : {}),
      },
      orderBy: { dibuatPada: 'desc' },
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

    return rows
      .filter((r): r is typeof r & { email: string } => Boolean(r.email))
      .map((r) => this.toAuthenticatedUser(r));
  }

  async createUser(
    dto: CreateUserDto,
    actor?: AuthenticatedUser,
  ): Promise<AuthenticatedUser> {
    const existing = await this.prisma.pengguna.findUnique({
      where: { email: dto.email },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException('Email sudah terdaftar');
    }

    const warungId = actor ? await this.ensureOwnerWarungId(actor) : null;
    const passwordHash = await hashPassword(dto.password);
    const created = await this.prisma.pengguna.create({
      data: {
        warungId,
        nama: dto.nama,
        email: dto.email,
        passwordHash,
        peran: (dto.peran ?? PeranPengguna.staf) as PeranPengguna,
        kontak: dto.kontak ?? null,
        aktif: true,
      },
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

    return this.toAuthenticatedUser(created);
  }

  async updateUser(
    targetUserId: string,
    dto: UpdateUserDto,
    actor: AuthenticatedUser,
  ): Promise<AuthenticatedUser> {
    if (targetUserId === actor.id && dto.aktif === false) {
      throw new BadRequestException(
        'Tidak dapat menonaktifkan akun sendiri',
      );
    }

    const existing = await this.prisma.pengguna.findUnique({
      where: { id: targetUserId },
      select: { id: true, warungId: true },
    });
    if (!existing) {
      throw new NotFoundException('Pengguna tidak ditemukan');
    }

    if (actor.warungId && existing.warungId !== actor.warungId) {
      throw new ForbiddenException('Pengguna bukan bagian dari warung Anda');
    }

    const passwordHash = dto.password
      ? await hashPassword(dto.password)
      : undefined;

    const updated = await this.prisma.$transaction(async (tx) => {
      const user = await tx.pengguna.update({
        where: { id: targetUserId },
        data: {
          ...(dto.nama !== undefined ? { nama: dto.nama } : {}),
          ...(dto.kontak !== undefined ? { kontak: dto.kontak } : {}),
          ...(dto.aktif !== undefined ? { aktif: dto.aktif } : {}),
          ...(passwordHash ? { passwordHash } : {}),
        },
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

      if (dto.aktif === false || passwordHash) {
        await tx.refreshToken.updateMany({
          where: { penggunaId: targetUserId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }

      return user;
    });

    this.readCache?.invalidateUser(targetUserId);
    return this.toAuthenticatedUser(updated);
  }

  async updateUserStatus(
    targetUserId: string,
    dto: UpdateUserStatusDto,
    actorOrId: { id: string; warungId?: string | null } | string,
  ): Promise<AuthenticatedUser> {
    const actor =
      typeof actorOrId === 'string'
        ? { id: actorOrId, warungId: null }
        : actorOrId;

    if (targetUserId === actor.id && !dto.aktif) {
      throw new BadRequestException(
        'Tidak dapat menonaktifkan akun sendiri',
      );
    }

    const existing = await this.prisma.pengguna.findUnique({
      where: { id: targetUserId },
      select: { id: true, warungId: true },
    });
    if (!existing) {
      throw new NotFoundException('Pengguna tidak ditemukan');
    }

    if (actor.warungId && existing.warungId !== actor.warungId) {
      throw new ForbiddenException('Pengguna bukan bagian dari warung Anda');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const user = await tx.pengguna.update({
        where: { id: targetUserId },
        data: { aktif: dto.aktif },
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

      if (!dto.aktif) {
        await tx.refreshToken.updateMany({
          where: { penggunaId: targetUserId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }

      return user;
    });

    this.readCache?.invalidateUser(targetUserId);
    return this.toAuthenticatedUser(updated);
  }

  private async ensureOwnerWarungId(actor: AuthenticatedUser): Promise<string> {
    if (actor.warungId) {
      return actor.warungId;
    }

    const dbUser = await this.prisma.pengguna.findUnique({
      where: { id: actor.id },
      select: { warungId: true, nama: true, kontak: true },
    });
    if (dbUser?.warungId) {
      return dbUser.warungId;
    }

    const createdWarung = await this.prisma.warung.create({
      data: {
        nama: `Warung ${dbUser?.nama || actor.nama}`,
        kontak: dbUser?.kontak ?? actor.kontak ?? null,
      },
      select: { id: true },
    });

    await this.prisma.pengguna.update({
      where: { id: actor.id },
      data: { warungId: createdWarung.id },
    });

    return createdWarung.id;
  }

  private async issueTokens(
    user: AuthenticatedUser,
    meta: RequestMeta,
  ): Promise<AuthTokens> {
    const accessToken = await this.signAccessToken(user);
    const refreshToken = generateRefreshToken();
    const tokenHash = hashToken(refreshToken);

    await this.prisma.refreshToken.create({
      data: {
        penggunaId: user.id,
        tokenHash,
        expiresAt: this.computeRefreshExpiry(),
        userAgent: meta.userAgent?.slice(0, 255) ?? null,
        ipAddress: meta.ipAddress?.slice(0, 64) ?? null,
      },
    });

    return {
      accessToken,
      refreshToken,
      expiresIn: this.accessExpiresIn,
    };
  }

  private signAccessToken(user: AuthenticatedUser): Promise<string> {
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      peran: user.peran,
      warungId: user.warungId ?? null,
      type: 'access',
    };
    return this.jwtService.signAsync(payload);
  }

  private computeRefreshExpiry(): Date {
    const days =
      Number.isFinite(this.refreshExpiresDays) && this.refreshExpiresDays > 0
        ? this.refreshExpiresDays
        : 7;
    return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  }

  private toAuthenticatedUser(user: {
    id: string;
    warungId?: string | null;
    nama: string;
    email: string | null;
    peran: PeranPengguna;
    kontak: string | null;
    aktif: boolean;
  }): AuthenticatedUser {
    if (!user.email) {
      throw new UnauthorizedException('Akun tidak memiliki email');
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
