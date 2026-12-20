import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, PengaturanService } from '../pengaturan/pengaturan.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RestockService } from './restock.service.js';

describe('RestockService (BL-08, BL-09)', () => {
  let service: RestockService;
  let prisma: {
    menuHarian: { findUnique: ReturnType<typeof vi.fn> };
    batchStok: { findMany: ReturnType<typeof vi.fn> };
    hargaSupplier: { findMany: ReturnType<typeof vi.fn> };
    usulanRestock: { create: ReturnType<typeof vi.fn> };
    usulanRestockOpsi: { create: ReturnType<typeof vi.fn> };
    supplier: { findMany: ReturnType<typeof vi.fn> };
  };
  let pengaturan: { get: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    prisma = {
      menuHarian: { findUnique: vi.fn() },
      batchStok: { findMany: vi.fn().mockResolvedValue([]) },
      hargaSupplier: { findMany: vi.fn() },
      usulanRestock: { create: vi.fn().mockResolvedValue({ id: 'us-1' }) },
      usulanRestockOpsi: { create: vi.fn().mockResolvedValue({}) },
      supplier: { findMany: vi.fn() },
    };
    pengaturan = {
      get: vi.fn(async (key: keyof typeof DEFAULT_SETTINGS) => DEFAULT_SETTINGS[key]),
    };
    service = new RestockService(
      prisma as unknown as PrismaService,
      pengaturan as unknown as PengaturanService,
    );
  });

  it('BL-08 & BL-09: rounds packs up (7.5 kg / 5 kg = 2 packs = Rp 300,000) and flags LATE supplier', async () => {
    const today = new Date();
    prisma.menuHarian.findUnique.mockResolvedValue({
      id: 'mh-1',
      tanggal: today,
      items: [
        {
          targetPorsi: 10,
          menu: {
            jumlahPorsiResep: 1,
            resepItems: [
              {
                bahanId: 'beras',
                qty: 750, // 10 * 750 = 7,500 g (7.5 kg)
                susutPct: 0,
                bahan: { nama: 'Beras', stokMinimum: 0 },
              },
            ],
          },
        },
      ],
    });

    const supFast = {
      id: 'sup-fast',
      nama: 'Toko Cepat',
      leadTimeHari: 0,
      minimumOrder: 0,
      biayaKirim: 0,
      aktif: true,
    };
    const supLate = {
      id: 'sup-late',
      nama: 'Toko Lambat',
      leadTimeHari: 5,
      minimumOrder: 0,
      biayaKirim: 0,
      aktif: true,
    };

    prisma.supplier.findMany.mockResolvedValue([supFast, supLate]);
    prisma.hargaSupplier.findMany.mockResolvedValue([
      {
        supplierId: 'sup-late',
        supplier: supLate,
        harga: 140000,
        satuanKemasan: 'karung 5kg',
        isiKemasanSatuanDasar: 5000,
        berlakuDari: today,
      },
      {
        supplierId: 'sup-fast',
        supplier: supFast,
        harga: 150000,
        satuanKemasan: 'karung 5kg',
        isiKemasanSatuanDasar: 5000,
        berlakuDari: today,
      },
    ]);

    const res = await service.hitung({ menuHarianId: 'mh-1' });

    expect(res.shortages[0].qtyKurang).toBe(7500);

    const lateSingle = res.options.find(
      (o) => o.type === 'SINGLE_SUPPLIER' && o.supplierId === 'sup-late',
    );
    const fastSingle = res.options.find(
      (o) => o.type === 'SINGLE_SUPPLIER' && o.supplierId === 'sup-fast',
    );

    expect(lateSingle?.isLate).toBe(true);
    expect(lateSingle?.recommended).toBe(false);
    expect(fastSingle?.total).toBe(300000); // 2 packs * 150,000
    expect(fastSingle?.recommended).toBe(true);
  });
});
