import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, PengaturanService } from '../pengaturan/pengaturan.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DashboardService } from './dashboard.service.js';

describe('DashboardService (FR-DSH-01..03)', () => {
  let service: DashboardService;

  beforeEach(() => {
    const today = new Date('2026-12-21T00:00:00.000Z');
    const prisma = {
      bahan: { count: vi.fn().mockResolvedValue(4) },
      batchStok: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'b-1',
            bahanId: 'ayam',
            qtySisa: 2000,
            hargaPerSatuanDasar: 38,
            tglKedaluwarsa: new Date('2026-12-22T00:00:00.000Z'),
            bahan: { id: 'ayam', nama: 'Ayam Fillet', satuanDasar: 'gram' },
          },
        ]),
      },
      menuHarian: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'mh-1',
          tanggal: today,
          status: 'draft',
          estimasiLimbahDihindariRp: 76000,
          items: [
            {
              menuId: 'm-1',
              targetPorsi: 20,
              skor: 0.92,
              menu: { id: 'm-1', nama: 'Ayam Geprek', hargaJual: 18000 },
            },
          ],
        }),
        aggregate: vi.fn().mockResolvedValue({
          _sum: { estimasiLimbahDihindariRp: 76000 },
        }),
      },
      approval: {
        findMany: vi.fn().mockResolvedValue([{ id: 'app-1', status: 'menunggu' }]),
      },
      pesanan: {
        groupBy: vi.fn().mockResolvedValue([
          { status: 'draft', _count: { id: 2 } },
        ]),
      },
      agentRun: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    };
    const pengaturan = {
      get: vi.fn(async (key: keyof typeof DEFAULT_SETTINGS) => DEFAULT_SETTINGS[key]),
    };

    service = new DashboardService(
      prisma as unknown as PrismaService,
      pengaturan as unknown as PengaturanService,
    );
  });

  it('aggregates expiring stock, daily menu, approvals, and pesanan counts', async () => {
    const summary = await service.getSummary('2026-12-21');

    expect(summary.stok.totalBahanAktif).toBe(4);
    expect(summary.stok.expiringBatchCount).toBe(1);
    expect(summary.stok.expiringValueRp).toBe(76000);
    expect(summary.menuHariIni?.items).toHaveLength(1);
    expect(summary.approval.menungguCount).toBe(1);
    expect(summary.pesanan.draft).toBe(2);
    expect(summary.totalEstimasiLimbahDihindariRp).toBe(76000);
  });
});
