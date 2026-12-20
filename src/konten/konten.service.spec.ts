import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApprovalService } from '../approval/approval.service.js';
import { KanalKonten, StatusKontenMenu, StatusMenuHarian } from '../generated/prisma/enums.js';
import { DEFAULT_SETTINGS, PengaturanService } from '../pengaturan/pengaturan.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { KontenService } from './konten.service.js';

describe('KontenService (BL-14)', () => {
  let service: KontenService;
  let prisma: {
    menuHarian: { findUnique: ReturnType<typeof vi.fn> };
    kontenMenu: {
      count: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
    };
  };
  let pengaturan: { get: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    prisma = {
      menuHarian: { findUnique: vi.fn() },
      kontenMenu: {
        count: vi.fn().mockResolvedValue(0),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'konten-1',
          ...data,
        })),
        findUnique: vi.fn(),
      },
    };
    pengaturan = {
      get: vi.fn(async (key: keyof typeof DEFAULT_SETTINGS) => DEFAULT_SETTINGS[key]),
    };
    service = new KontenService(
      prisma as unknown as PrismaService,
      pengaturan as unknown as PengaturanService,
      {} as ApprovalService,
    );
  });

  it('BL-14: flags price mismatch in validationErrors and blocks ajukanApproval', async () => {
    prisma.menuHarian.findUnique.mockResolvedValue({
      id: 'mh-1',
      status: StatusMenuHarian.draft,
      items: [{ menuId: 'm-1', menu: { nama: 'Ayam Bakar', hargaJual: 15000 } }],
    });

    const created = await service.create({
      menuHarianId: 'mh-1',
      kanal: 'wa',
      gaya: 'santai',
      teks: 'Menu hari ini: Ayam Bakar cuma Rp 12.000!',
    });

    expect(created.status).toBe(StatusKontenMenu.draft);
    expect(created.validationErrors).toEqual(
      expect.arrayContaining([
        expect.stringContaining('12.000'),
      ]),
    );

    prisma.kontenMenu.findUnique.mockResolvedValue({
      ...created,
      kanal: KanalKonten.wa,
      menuHarian: { items: [] },
    });

    await expect(service.ajukanApproval('konten-1')).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });
});
