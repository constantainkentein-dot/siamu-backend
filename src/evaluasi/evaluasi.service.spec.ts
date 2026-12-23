import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApprovalService } from '../approval/approval.service.js';
import { KeluhanHarga, KendalaTambah } from '../generated/prisma/enums.js';
import { HppService } from '../hpp/hpp.service.js';
import { KuesionerService } from '../kuesioner/kuesioner.service.js';
import { DEFAULT_SETTINGS, PengaturanService } from '../pengaturan/pengaturan.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { EvaluasiService, HistoryWindowRow } from './evaluasi.service.js';

describe('EvaluasiService (EV-H & EV-I, BE-01..09)', () => {
  let service: EvaluasiService;
  let prisma: {
    pemantauanHarga: {
      findFirst: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    evaluasiItem: { findMany: ReturnType<typeof vi.fn> };
    permintaanUbahHarga: { create: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let approvalService: { requestApprovalInTx: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    prisma = {
      pemantauanHarga: {
        findFirst: vi.fn(),
        update: vi.fn().mockResolvedValue({}),
      },
      evaluasiItem: { findMany: vi.fn() },
      permintaanUbahHarga: {
        create: vi.fn().mockResolvedValue({ id: 'perm-1' }),
      },
      $transaction: vi.fn(async (cb: (tx: typeof prisma) => unknown) => cb(prisma)),
    };
    approvalService = {
      requestApprovalInTx: vi.fn().mockResolvedValue({ id: 'app-1' }),
    };
    const pengaturan = {
      get: vi.fn(async (key: keyof typeof DEFAULT_SETTINGS) => DEFAULT_SETTINGS[key]),
    };

    service = new EvaluasiService(
      prisma as unknown as PrismaService,
      {} as KuesionerService,
      pengaturan as unknown as PengaturanService,
      {} as HppService,
      approvalService as unknown as ApprovalService,
    );
  });

  it('EV-H Scenario A (SRS-02 5.3): sold out with unfulfilled demand -> 25 portions', () => {
    const window: HistoryWindowRow[] = [
      { tanggal: '2026-12-22', porsiDisiapkan: 20, porsiTerjual: 20, porsiSisa: 0, sellThroughPersen: 100, kehabisan: true, jamHabis: '16:00', kecepatanHabis: 0.6, pemintaTakTerlayani: 4, keluhanHarga: KeluhanHarga.TIDAK_ADA, kendalaTambah: KendalaTambah.BISA_TAMBAH },
      { tanggal: '2026-12-21', porsiDisiapkan: 20, porsiTerjual: 20, porsiSisa: 0, sellThroughPersen: 100, kehabisan: true, jamHabis: '17:00', kecepatanHabis: 0.7, pemintaTakTerlayani: 2, keluhanHarga: KeluhanHarga.TIDAK_ADA, kendalaTambah: KendalaTambah.BISA_TAMBAH },
      { tanggal: '2026-12-20', porsiDisiapkan: 20, porsiTerjual: 18, porsiSisa: 2, sellThroughPersen: 90, kehabisan: false, jamHabis: null, kecepatanHabis: null, pemintaTakTerlayani: 0, keluhanHarga: KeluhanHarga.TIDAK_ADA, kendalaTambah: KendalaTambah.BISA_TAMBAH },
      { tanggal: '2026-12-19', porsiDisiapkan: 20, porsiTerjual: 20, porsiSisa: 0, sellThroughPersen: 100, kehabisan: true, jamHabis: '16:30', kecepatanHabis: 0.65, pemintaTakTerlayani: 5, keluhanHarga: KeluhanHarga.TIDAK_ADA, kendalaTambah: KendalaTambah.BISA_TAMBAH },
      { tanggal: '2026-12-18', porsiDisiapkan: 20, porsiTerjual: 20, porsiSisa: 0, sellThroughPersen: 100, kehabisan: true, jamHabis: '16:00', kecepatanHabis: 0.6, pemintaTakTerlayani: 3, keluhanHarga: KeluhanHarga.TIDAK_ADA, kendalaTambah: KendalaTambah.BISA_TAMBAH },
    ];

    const qty = service.calculateNextPortions(window, {
      langkahPorsi: 1,
      bufferPersen: 10,
    });
    expect(qty.porsiBerikut).toBe(25);

    const price = service.evaluatePriceSignal(window, {
      hargaLama: 18000,
      stepHargaRp: 500,
      hasRecentPriceChange: false,
      hasRecentRejection: false,
      hppComplete: true,
    });
    expect(price.kekuatan).toBe('TIDAK_ADA');
  });

  it('EV-H Scenario C (SRS-02 5.3): consistent leftovers -> 16 portions & no price increase', () => {
    const window: HistoryWindowRow[] = [14, 15, 13, 16, 14].map((terjual, i) => ({
      tanggal: `2026-12-${22 - i}`,
      porsiDisiapkan: 20,
      porsiTerjual: terjual,
      porsiSisa: 20 - terjual,
      sellThroughPersen: (terjual / 20) * 100,
      kehabisan: false,
      jamHabis: null,
      kecepatanHabis: null,
      pemintaTakTerlayani: 0,
      keluhanHarga: KeluhanHarga.TIDAK_ADA,
      kendalaTambah: KendalaTambah.BISA_TAMBAH,
    }));

    const qty = service.calculateNextPortions(window, {
      langkahPorsi: 1,
      bufferPersen: 10,
    });
    expect(qty.porsiBerikut).toBe(16);

    const price = service.evaluatePriceSignal(window, {
      hargaLama: 15000,
      stepHargaRp: 500,
      hasRecentPriceChange: false,
      hasRecentRejection: false,
      hppComplete: true,
    });
    expect(price.kekuatan).toBe('TIDAK_ADA');
  });

  it('EV-H: oscillation damping suppresses flip when delta <= 15%', () => {
    const window: HistoryWindowRow[] = [18, 19, 18].map((t, i) => ({
      tanggal: `2026-12-${22 - i}`,
      porsiDisiapkan: 20,
      porsiTerjual: t,
      porsiSisa: 20 - t,
      sellThroughPersen: (t / 20) * 100,
      kehabisan: false,
      jamHabis: null,
      kecepatanHabis: null,
      pemintaTakTerlayani: 0,
      keluhanHarga: null,
      kendalaTambah: null,
    }));

    // avgQ = 18.33, with 10% buffer = 20.16 -> 21 (up from 20), but prevSaran went DOWN (22 -> 20)
    const qty = service.calculateNextPortions(window, {
      langkahPorsi: 1,
      bufferPersen: 10,
      prevSaran: { nilaiLama: 22, nilaiBaru: 20 },
    });
    expect(qty.porsiBerikut).toBe(20);
  });

  it('EV-I Scenario B (SRS-02 5.3): TERBATAS_KAPASITAS + fast sell-out -> KUAT signal (+500 -> 18500)', () => {
    const window: HistoryWindowRow[] = [
      { tanggal: '2026-12-22', porsiDisiapkan: 20, porsiTerjual: 20, porsiSisa: 0, sellThroughPersen: 100, kehabisan: true, jamHabis: '13:00', kecepatanHabis: 0.3, pemintaTakTerlayani: 4, keluhanHarga: KeluhanHarga.TIDAK_ADA, kendalaTambah: KendalaTambah.TERBATAS_KAPASITAS },
      { tanggal: '2026-12-21', porsiDisiapkan: 20, porsiTerjual: 20, porsiSisa: 0, sellThroughPersen: 100, kehabisan: true, jamHabis: '14:00', kecepatanHabis: 0.4, pemintaTakTerlayani: 2, keluhanHarga: KeluhanHarga.TIDAK_ADA, kendalaTambah: KendalaTambah.TERBATAS_KAPASITAS },
      { tanggal: '2026-12-20', porsiDisiapkan: 20, porsiTerjual: 18, porsiSisa: 2, sellThroughPersen: 90, kehabisan: false, jamHabis: null, kecepatanHabis: null, pemintaTakTerlayani: 0, keluhanHarga: KeluhanHarga.TIDAK_ADA, kendalaTambah: KendalaTambah.TERBATAS_KAPASITAS },
      { tanggal: '2026-12-19', porsiDisiapkan: 20, porsiTerjual: 20, porsiSisa: 0, sellThroughPersen: 100, kehabisan: true, jamHabis: '13:30', kecepatanHabis: 0.35, pemintaTakTerlayani: 5, keluhanHarga: KeluhanHarga.TIDAK_ADA, kendalaTambah: KendalaTambah.TERBATAS_KAPASITAS },
      { tanggal: '2026-12-18', porsiDisiapkan: 20, porsiTerjual: 20, porsiSisa: 0, sellThroughPersen: 100, kehabisan: true, jamHabis: '13:00', kecepatanHabis: 0.3, pemintaTakTerlayani: 3, keluhanHarga: KeluhanHarga.TIDAK_ADA, kendalaTambah: KendalaTambah.TERBATAS_KAPASITAS },
    ];

    const price = service.evaluatePriceSignal(window, {
      hargaLama: 18000,
      stepHargaRp: 500,
      hasRecentPriceChange: false,
      hasRecentRejection: false,
      hppComplete: true,
    });
    expect(price.kekuatan).toBe('KUAT');
    expect(price.hargaBaru).toBe(18500);

    // Keluhan BANYAK blocks price increase
    const blocked = service.evaluatePriceSignal(
      [{ ...window[0], keluhanHarga: KeluhanHarga.BANYAK }, ...window.slice(1)],
      {
        hargaLama: 18000,
        stepHargaRp: 500,
        hasRecentPriceChange: false,
        hasRecentRejection: false,
        hppComplete: true,
      },
    );
    expect(blocked.kekuatan).toBe('TIDAK_ADA');
  });

  it('EV-I BE-09: triggers R2 price-down proposal when post-change sales drop >= 20%', async () => {
    prisma.pemantauanHarga.findFirst.mockResolvedValue({
      id: 'mon-1',
      menuId: 'm-1',
      hargaLama: 18000,
      hargaBaru: 18500,
      mulaiTanggal: new Date('2026-12-15T00:00:00.000Z'),
      avgTerjualSebelum: 20,
      status: 'DIPANTAU',
    });
    prisma.evaluasiItem.findMany.mockResolvedValue(
      [14, 15, 14, 15, 14].map((t) => ({
        porsiTerjual: t,
        sellThroughPersen: (t / 20) * 100,
      })),
    );

    const res = await service.evaluatePostPriceImpact('m-1');
    expect(res).toEqual({ reverted: true, approvalId: 'app-1' });
    expect(approvalService.requestApprovalInTx).toHaveBeenCalledTimes(1);
  });

  it('startEvaluation generates questionnaire with PORSI_SISA, PEMINTA_TAK_TERLAYANI, JAM_HABIS, KENDALA_TAMBAH, KELUHAN_HARGA', async () => {
    const todayStr = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
    const fullPrisma = {
      agentRun: { findFirst: vi.fn().mockResolvedValue(null) },
      warung: { findFirst: vi.fn().mockResolvedValue({ id: 'w-1', jamBuka: '08:00', jamTutup: '20:00' }) },
      menuHarian: { findFirst: vi.fn().mockResolvedValue(null) },
      menu: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'm-1', nama: 'Ayam Geprek', jumlahPorsiResep: 10, targetPorsiBerikut: 20 },
        ]),
      },
      evaluasiHarian: {
        upsert: vi.fn().mockResolvedValue({ id: 'ev-1' }),
        update: vi.fn().mockResolvedValue({}),
      },
      evaluasiItem: {
        upsert: vi.fn().mockResolvedValue({}),
        findMany: vi.fn().mockResolvedValue([
          {
            menuId: 'm-1',
            porsiDisiapkan: 20,
            porsiTerjual: 0,
            porsiSisa: 20,
            kehabisan: false,
            jamHabis: null,
            pemintaTakTerlayani: 0,
            kendalaTambah: null,
            keluhanHarga: null,
            menu: { nama: 'Ayam Geprek' },
          },
        ]),
      },
      sesiPertanyaan: {
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'sesi-ev-1',
          ...data,
        })),
      },
    };
    const kuesioner = new KuesionerService(fullPrisma as unknown as PrismaService);
    const evalSvc = new EvaluasiService(
      fullPrisma as unknown as PrismaService,
      kuesioner,
      { get: vi.fn() } as unknown as PengaturanService,
      {} as HppService,
      approvalService as unknown as ApprovalService,
    );

    const res = await evalSvc.startEvaluation(
      { tanggal: todayStr, pemicu: 'MANUAL' },
      { id: 'owner-1' },
    );

    expect(res.status).toBe('MENUNGGU_JAWABAN');
    expect(res.sesiAktifId).toBe('sesi-ev-1');
    const createdCall = fullPrisma.sesiPertanyaan.create.mock.calls[0][0] as {
      data: { pertanyaanJson: Array<{ kode: string }> };
    };
    expect(createdCall.data.pertanyaanJson.map((q) => q.kode)).toEqual([
      'PORSI_SISA',
      'PEMINTA_TAK_TERLAYANI',
      'JAM_HABIS',
      'KENDALA_TAMBAH',
      'KELUHAN_HARGA',
    ]);
  });
});
