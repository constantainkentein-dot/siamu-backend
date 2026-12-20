import { describe, expect, it, vi, beforeEach } from 'vitest';
import { DomainException } from '../common/exceptions/domain.exception.js';
import { DEFAULT_SETTINGS, PengaturanService } from '../pengaturan/pengaturan.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { HppService } from './hpp.service.js';

describe('HppService (BL-03, BL-04, BL-05)', () => {
  let service: HppService;
  let prisma: {
    menu: { findUnique: ReturnType<typeof vi.fn> };
    batchStok: { findMany: ReturnType<typeof vi.fn> };
    hargaSupplier: { findFirst: ReturnType<typeof vi.fn> };
    snapshotHpp: { create: ReturnType<typeof vi.fn> };
  };
  let pengaturan: { get: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    prisma = {
      menu: { findUnique: vi.fn() },
      batchStok: { findMany: vi.fn() },
      hargaSupplier: { findFirst: vi.fn() },
      snapshotHpp: { create: vi.fn().mockResolvedValue({ id: 'snap-1' }) },
    };
    pengaturan = {
      get: vi.fn(async (key: keyof typeof DEFAULT_SETTINGS) => DEFAULT_SETTINGS[key]),
    };
    service = new HppService(
      prisma as unknown as PrismaService,
      pengaturan as unknown as PengaturanService,
    );
  });

  it('BL-03 & BL-04: computes exact FEFO HPP (7170), margin (52.2%), and suggested price (18000)', async () => {
    prisma.menu.findUnique.mockResolvedValue({
      id: 'menu-1',
      nama: 'Ayam Goreng',
      jumlahPorsiResep: 10,
      hargaJual: 15000,
      targetMarginPct: 60,
      resepItems: [
        {
          bahanId: 'ayam',
          qty: 1500,
          susutPct: 5,
          bahan: { id: 'ayam', nama: 'Ayam' },
        },
        {
          bahanId: 'minyak',
          qty: 500,
          susutPct: 0,
          bahan: { id: 'minyak', nama: 'Minyak' },
        },
        {
          bahanId: 'bumbu',
          qty: 300,
          susutPct: 0,
          bahan: { id: 'bumbu', nama: 'Bumbu' },
        },
      ],
    });

    prisma.batchStok.findMany.mockImplementation(
      async ({ where }: { where: { bahanId: string } }) => {
        if (where.bahanId === 'ayam') {
          return [{ qtySisa: 5000, hargaPerSatuanDasar: 36, tglMasuk: new Date() }];
        }
        if (where.bahanId === 'minyak') {
          return [{ qtySisa: 5000, hargaPerSatuanDasar: 18, tglMasuk: new Date() }];
        }
        if (where.bahanId === 'bumbu') {
          return [{ qtySisa: 5000, hargaPerSatuanDasar: 20, tglMasuk: new Date() }];
        }
        return [];
      },
    );

    const [res] = await service.hitung({
      menuIds: ['menu-1'],
      metode: 'FEFO_BATCH',
      persistSnapshot: true,
    });

    expect(res.hpp).toBe(7170);
    expect(res.marginRp).toBe(7830);
    expect(res.marginPct).toBe(52.2);
    expect(res.diBawahTarget).toBe(true);
    expect(res.suggestedPrice).toBe(18000);
  });

  it('BL-05: throws COST_INCOMPLETE (422) when a bahan has no batch and no supplier price', async () => {
    prisma.menu.findUnique.mockResolvedValue({
      id: 'menu-1',
      nama: 'Ayam Goreng',
      jumlahPorsiResep: 1,
      hargaJual: 15000,
      targetMarginPct: 40,
      resepItems: [
        {
          bahanId: 'b-missing',
          qty: 100,
          susutPct: 0,
          bahan: { id: 'b-missing', nama: 'Daun Salam' },
        },
      ],
    });
    prisma.batchStok.findMany.mockResolvedValue([]);
    prisma.hargaSupplier.findFirst.mockResolvedValue(null);

    await expect(
      service.hitung({ menuIds: ['menu-1'], persistSnapshot: false }),
    ).rejects.toMatchObject({
      code: 'COST_INCOMPLETE',
    });

    try {
      await service.hitung({ menuIds: ['menu-1'], persistSnapshot: false });
    } catch (err) {
      expect(err).toBeInstanceOf(DomainException);
      expect((err as DomainException).getStatus()).toBe(422);
    }
  });
});
