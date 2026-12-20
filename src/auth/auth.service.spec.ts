import {
  BadRequestException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PeranPengguna } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuthService } from './auth.service.js';
import { hashPassword, hashToken } from './utils/password.util.js';

describe('AuthService', () => {
  let service: AuthService;
  let prisma: {
    pengguna: {
      findUnique: ReturnType<typeof vi.fn>;
      count: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    refreshToken: {
      create: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
    };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let jwtService: { signAsync: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    prisma = {
      pengguna: {
        findUnique: vi.fn(),
        count: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
      },
      refreshToken: {
        create: vi.fn(),
        findUnique: vi.fn(),
        update: vi.fn(),
        updateMany: vi.fn(),
      },
      $transaction: vi.fn(async (cb: (tx: typeof prisma) => unknown) =>
        cb(prisma),
      ),
    };
    jwtService = {
      signAsync: vi.fn().mockResolvedValue('mock.access.jwt'),
    };
    service = new AuthService(
      prisma as unknown as PrismaService,
      jwtService as unknown as JwtService,
    );
  });

  describe('register', () => {
    it('assigns pemilik role to the first registered user', async () => {
      prisma.pengguna.findUnique.mockResolvedValue(null);
      prisma.pengguna.count.mockResolvedValue(0);
      prisma.pengguna.create.mockResolvedValue({
        id: 'user-1',
        nama: 'Budi Pemilik',
        email: 'budi@warung.id',
        peran: PeranPengguna.pemilik,
        kontak: '08123',
        aktif: true,
      });
      prisma.refreshToken.create.mockResolvedValue({ id: 'rt-1' });

      const res = await service.register({
        nama: 'Budi Pemilik',
        email: 'budi@warung.id',
        password: 'password123',
        kontak: '08123',
      });

      expect(res.user.peran).toBe(PeranPengguna.pemilik);
      expect(res.tokens.accessToken).toBe('mock.access.jwt');
      expect(res.tokens.refreshToken).toBeTruthy();
      expect(prisma.refreshToken.create).toHaveBeenCalledTimes(1);
    });

    it('assigns staf role when a pemilik already exists', async () => {
      prisma.pengguna.findUnique.mockResolvedValue(null);
      prisma.pengguna.count.mockResolvedValue(1);
      prisma.pengguna.create.mockResolvedValue({
        id: 'user-2',
        nama: 'Siti Staf',
        email: 'siti@warung.id',
        peran: PeranPengguna.staf,
        kontak: null,
        aktif: true,
      });
      prisma.refreshToken.create.mockResolvedValue({ id: 'rt-2' });

      const res = await service.register({
        nama: 'Siti Staf',
        email: 'siti@warung.id',
        password: 'password123',
      });

      expect(res.user.peran).toBe(PeranPengguna.staf);
    });

    it('throws ConflictException if email is already registered', async () => {
      prisma.pengguna.findUnique.mockResolvedValue({ id: 'existing' });

      await expect(
        service.register({
          nama: 'Dup',
          email: 'dup@warung.id',
          password: 'password123',
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('login', () => {
    it('logs in valid user and issues tokens', async () => {
      const passwordHash = await hashPassword('secret1234');
      prisma.pengguna.findUnique.mockResolvedValue({
        id: 'user-1',
        nama: 'Budi',
        email: 'budi@warung.id',
        passwordHash,
        peran: PeranPengguna.pemilik,
        kontak: null,
        aktif: true,
      });
      prisma.refreshToken.create.mockResolvedValue({ id: 'rt-1' });

      const res = await service.login({
        email: 'budi@warung.id',
        password: 'secret1234',
      });

      expect(res.user.id).toBe('user-1');
      expect(res.tokens.accessToken).toBe('mock.access.jwt');
    });

    it('throws UnauthorizedException for wrong password', async () => {
      const passwordHash = await hashPassword('secret1234');
      prisma.pengguna.findUnique.mockResolvedValue({
        id: 'user-1',
        nama: 'Budi',
        email: 'budi@warung.id',
        passwordHash,
        peran: PeranPengguna.pemilik,
        kontak: null,
        aktif: true,
      });

      await expect(
        service.login({
          email: 'budi@warung.id',
          password: 'wrong-password',
        }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('throws UnauthorizedException for inactive user', async () => {
      const passwordHash = await hashPassword('secret1234');
      prisma.pengguna.findUnique.mockResolvedValue({
        id: 'user-1',
        nama: 'Budi',
        email: 'budi@warung.id',
        passwordHash,
        peran: PeranPengguna.pemilik,
        kontak: null,
        aktif: false,
      });

      await expect(
        service.login({
          email: 'budi@warung.id',
          password: 'secret1234',
        }),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('refresh', () => {
    it('rotates refresh token on valid request', async () => {
      const rawToken = 'valid-refresh-token';
      prisma.refreshToken.findUnique.mockResolvedValue({
        id: 'rt-1',
        penggunaId: 'user-1',
        tokenHash: hashToken(rawToken),
        expiresAt: new Date(Date.now() + 60_000),
        revokedAt: null,
        pengguna: {
          id: 'user-1',
          nama: 'Budi',
          email: 'budi@warung.id',
          peran: PeranPengguna.pemilik,
          kontak: null,
          aktif: true,
        },
      });
      prisma.refreshToken.create.mockResolvedValue({ id: 'rt-2' });
      prisma.refreshToken.update.mockResolvedValue({ id: 'rt-1' });

      const res = await service.refresh({ refreshToken: rawToken });

      expect(res.tokens.accessToken).toBe('mock.access.jwt');
      expect(res.tokens.refreshToken).not.toBe(rawToken);
      expect(prisma.refreshToken.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'rt-1' },
          data: expect.objectContaining({ replacedById: 'rt-2' }),
        }),
      );
    });

    it('revokes all user tokens on refresh token reuse', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue({
        id: 'rt-1',
        penggunaId: 'user-1',
        tokenHash: 'hash',
        expiresAt: new Date(Date.now() + 60_000),
        revokedAt: new Date(),
        pengguna: {
          id: 'user-1',
          nama: 'Budi',
          email: 'budi@warung.id',
          peran: PeranPengguna.pemilik,
          kontak: null,
          aktif: true,
        },
      });

      await expect(
        service.refresh({ refreshToken: 'reused-token' }),
      ).rejects.toThrow(UnauthorizedException);

      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { penggunaId: 'user-1', revokedAt: null },
        }),
      );
    });
  });

  describe('updateUserStatus', () => {
    it('prevents self-deactivation', async () => {
      await expect(
        service.updateUserStatus('user-1', { aktif: false }, 'user-1'),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
