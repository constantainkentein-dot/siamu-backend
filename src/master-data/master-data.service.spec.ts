import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DomainException } from '../common/exceptions/domain.exception.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { MasterDataService } from './master-data.service.js';

describe('MasterDataService (Multi-Tenant Isolation)', () => {
  let service: MasterDataService;
  let prisma: {
    bahan: {
      findMany: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    menu: {
      findMany: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
    };
    supplier: {
      findMany: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
    };
  };

  beforeEach(() => {
    prisma = {
      bahan: {
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'bahan-1',
          ...data,
        })),
        findUnique: vi.fn(),
        update: vi.fn(),
      },
      menu: {
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'menu-1',
          ...data,
        })),
        findUnique: vi.fn(),
      },
      supplier: {
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'sup-1',
          ...data,
        })),
        findUnique: vi.fn(),
      },
    };
    service = new MasterDataService(prisma as unknown as PrismaService);
  });

  it('scopes listBahan, listMenu, and listSupplier by warungId', async () => {
    await service.listBahan(50, undefined, 'warung-new');
    expect(prisma.bahan.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { warungId: 'warung-new' } }),
    );

    await service.listMenu(50, undefined, 'warung-new');
    expect(prisma.menu.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { warungId: 'warung-new' } }),
    );

    await service.listSupplier(50, undefined, 'warung-new');
    expect(prisma.supplier.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { warungId: 'warung-new' } }),
    );
  });

  it('sets warungId when creating bahan, menu, and supplier', async () => {
    await service.createBahan(
      {
        nama: 'Beras',
        satuanDasar: 'gram',
        stokMinimum: 1000,
      },
      'warung-new',
    );
    expect(prisma.bahan.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ warungId: 'warung-new', nama: 'Beras' }),
      }),
    );

    await service.createMenu(
      {
        nama: 'Nasi Goreng',
        jumlahPorsiResep: 1,
        hargaJual: 15000,
        targetMarginPct: 40,
      },
      'warung-new',
    );
    expect(prisma.menu.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          warungId: 'warung-new',
          nama: 'Nasi Goreng',
        }),
      }),
    );

    await service.createSupplier(
      {
        nama: 'Toko Sembako',
        leadTimeHari: 1,
        minimumOrder: 50000,
        biayaKirim: 5000,
      },
      'warung-new',
    );
    expect(prisma.supplier.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          warungId: 'warung-new',
          nama: 'Toko Sembako',
        }),
      }),
    );
  });

  it('rejects cross-tenant updateBahan with FORBIDDEN_ROLE', async () => {
    prisma.bahan.findUnique.mockResolvedValue({
      id: 'bahan-old',
      warungId: 'warung-old',
      version: 1,
    });

    await expect(
      service.updateBahan('bahan-old', { nama: 'Hacked' }, 1, 'warung-new'),
    ).rejects.toThrow(DomainException);
  });
});
