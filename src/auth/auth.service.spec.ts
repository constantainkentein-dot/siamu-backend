import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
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
    warung: {
      create: ReturnType<typeof vi.fn>;
    };
    pengguna: {
      findUnique: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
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
      warung: {
        create: vi.fn(),
      },
      pengguna: {
        findUnique: vi.fn(),
        findMany: vi.fn(),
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
    it('creates a Warung and assigns pemilik role to the first registered user', async () => {
      prisma.pengguna.findUnique.mockResolvedValue(null);
      prisma.warung.create.mockResolvedValue({ id: 'warung-1' });
      prisma.pengguna.create.mockResolvedValue({
        id: 'user-1',
        warungId: 'warung-1',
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
        namaWarung: 'Warung Budi Jaya',
      });

      expect(prisma.warung.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ nama: 'Warung Budi Jaya' }),
        }),
      );
      expect(res.user.peran).toBe(PeranPengguna.pemilik);
      expect(res.user.warungId).toBe('warung-1');
      expect(res.tokens.accessToken).toBe('mock.access.jwt');
      expect(res.tokens.refreshToken).toBeTruthy();
      expect(prisma.refreshToken.create).toHaveBeenCalledTimes(1);
    });

    it('always creates a new Warung and assigns pemilik role even when other pemilik users already exist', async () => {
      prisma.pengguna.findUnique.mockResolvedValue(null);
      prisma.warung.create.mockResolvedValue({ id: 'warung-2' });
      prisma.pengguna.create.mockResolvedValue({
        id: 'user-2',
        warungId: 'warung-2',
        nama: 'Siti Owner',
        email: 'siti@warung.id',
        peran: PeranPengguna.pemilik,
        kontak: null,
        aktif: true,
      });
      prisma.refreshToken.create.mockResolvedValue({ id: 'rt-2' });

      const res = await service.register({
        nama: 'Siti Owner',
        email: 'siti@warung.id',
        password: 'password123',
      });

      expect(prisma.warung.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ nama: 'Warung Siti Owner' }),
        }),
      );
      expect(res.user.peran).toBe(PeranPengguna.pemilik);
      expect(res.user.warungId).toBe('warung-2');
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

  describe('staff management (listUsers, createUser, updateUser, updateUserStatus)', () => {
    const owner = {
      id: 'owner-1',
      warungId: 'warung-1',
      nama: 'Budi Pemilik',
      email: 'budi@warung.id',
      peran: PeranPengguna.pemilik,
      kontak: '08123',
      aktif: true,
    };

    it('lists staff scoped to the owner warungId', async () => {
      prisma.pengguna.findMany.mockResolvedValue([
        {
          id: 'staf-1',
          warungId: 'warung-1',
          nama: 'Adi Staf',
          email: 'adi@warung.id',
          peran: PeranPengguna.staf,
          kontak: null,
          aktif: true,
        },
      ]);

      const list = await service.listUsers(owner, PeranPengguna.staf);

      expect(prisma.pengguna.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { warungId: 'warung-1', peran: PeranPengguna.staf },
        }),
      );
      expect(list).toHaveLength(1);
      expect(list[0].peran).toBe(PeranPengguna.staf);
    });

    it('creates a staff member inheriting owner warungId', async () => {
      prisma.pengguna.findUnique.mockResolvedValue(null);
      prisma.pengguna.create.mockResolvedValue({
        id: 'staf-2',
        warungId: 'warung-1',
        nama: 'Rina Staf',
        email: 'rina@warung.id',
        peran: PeranPengguna.staf,
        kontak: '0856',
        aktif: true,
      });

      const created = await service.createUser(
        {
          nama: 'Rina Staf',
          email: 'rina@warung.id',
          password: 'password123',
          peran: 'staf',
          kontak: '0856',
        },
        owner,
      );

      expect(prisma.pengguna.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            warungId: 'warung-1',
            peran: PeranPengguna.staf,
          }),
        }),
      );
      expect(created.warungId).toBe('warung-1');
    });

    it('updates staff and revokes active refresh tokens on password change or deactivation', async () => {
      prisma.pengguna.findUnique.mockResolvedValue({
        id: 'staf-1',
        warungId: 'warung-1',
      });
      prisma.pengguna.update.mockResolvedValue({
        id: 'staf-1',
        warungId: 'warung-1',
        nama: 'Adi Updated',
        email: 'adi@warung.id',
        peran: PeranPengguna.staf,
        kontak: '0899',
        aktif: false,
      });

      const updated = await service.updateUser(
        'staf-1',
        { nama: 'Adi Updated', password: 'newPassword123', aktif: false },
        owner,
      );

      expect(updated.nama).toBe('Adi Updated');
      expect(updated.aktif).toBe(false);
      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { penggunaId: 'staf-1', revokedAt: null },
        }),
      );
    });

    it('rejects cross-warung updateUser and updateUserStatus with ForbiddenException', async () => {
      prisma.pengguna.findUnique.mockResolvedValue({
        id: 'other-staf',
        warungId: 'warung-lain',
      });

      await expect(
        service.updateUser('other-staf', { nama: 'Hacker' }, owner),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.updateUserStatus('other-staf', { aktif: false }, owner),
      ).rejects.toThrow(ForbiddenException);
    });

    it('prevents self-deactivation', async () => {
      await expect(
        service.updateUserStatus('owner-1', { aktif: false }, owner),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
