import { describe, expect, it } from 'vitest';
import {
  calculateNextPortions,
  computeDailyItemMetrics,
  computeSellOutSpeed,
  evaluatePostPriceImpactPure,
  evaluatePriceSignal,
  hasConsistentLeftovers,
  selectSameDayWindow,
} from './evaluator.engine.js';
import type { HistoryWindowRow } from './evaluator.types.js';

describe('Pure Evaluator Engine (BE-01..BE-11, SRS-02 5.3 & EV-H/EV-I)', () => {
  it('BE-01, BE-02, BE-05: computes sell-through, sisa, kehabisan, kecepatanHabis, and permintaanTeramati', () => {
    const metrics = computeDailyItemMetrics({
      porsiDisiapkan: 20,
      porsiTerjual: 20,
      kehabisan: true,
      jamHabis: '13:00',
      jamBuka: '10:00',
      jamTutup: '20:00',
      pemintaTakTerlayani: 3,
    });
    expect(metrics.porsiSisa).toBe(0);
    expect(metrics.sellThroughPersen).toBe(100);
    expect(metrics.kehabisan).toBe(true);
    expect(metrics.kecepatanHabis).toBe(0.3);
    expect(metrics.permintaanTeramati).toBe(23);

    expect(computeSellOutSpeed('16:30', '10:00', '20:00')).toBe(0.65);
    expect(computeSellOutSpeed('08:00', '10:00', '20:00')).toBe(0);
    expect(computeSellOutSpeed('22:00', '10:00', '20:00')).toBe(1);
  });

  it('EV-H Scenario A (SRS-02 5.3): Ayam Geprek BISA_TAMBAH, habis sore -> 25 porsi, no price increase', () => {
    const window: HistoryWindowRow[] = [
      {
        tanggal: '2026-12-22',
        porsiDisiapkan: 20,
        porsiTerjual: 20,
        porsiSisa: 0,
        sellThroughPersen: 100,
        kehabisan: true,
        jamHabis: '16:00',
        kecepatanHabis: 0.6,
        pemintaTakTerlayani: 4,
        keluhanHarga: 'TIDAK_ADA',
        kendalaTambah: 'BISA_TAMBAH',
      },
      {
        tanggal: '2026-12-21',
        porsiDisiapkan: 20,
        porsiTerjual: 20,
        porsiSisa: 0,
        sellThroughPersen: 100,
        kehabisan: true,
        jamHabis: '17:00',
        kecepatanHabis: 0.7,
        pemintaTakTerlayani: 2,
        keluhanHarga: 'TIDAK_ADA',
        kendalaTambah: 'BISA_TAMBAH',
      },
      {
        tanggal: '2026-12-20',
        porsiDisiapkan: 20,
        porsiTerjual: 18,
        porsiSisa: 2,
        sellThroughPersen: 90,
        kehabisan: false,
        jamHabis: null,
        kecepatanHabis: null,
        pemintaTakTerlayani: 0,
        keluhanHarga: 'TIDAK_ADA',
        kendalaTambah: 'BISA_TAMBAH',
      },
      {
        tanggal: '2026-12-19',
        porsiDisiapkan: 20,
        porsiTerjual: 20,
        porsiSisa: 0,
        sellThroughPersen: 100,
        kehabisan: true,
        jamHabis: '16:30',
        kecepatanHabis: 0.65,
        pemintaTakTerlayani: 5,
        keluhanHarga: 'TIDAK_ADA',
        kendalaTambah: 'BISA_TAMBAH',
      },
      {
        tanggal: '2026-12-18',
        porsiDisiapkan: 20,
        porsiTerjual: 20,
        porsiSisa: 0,
        sellThroughPersen: 100,
        kehabisan: true,
        jamHabis: '16:00',
        kecepatanHabis: 0.6,
        pemintaTakTerlayani: 3,
        keluhanHarga: 'TIDAK_ADA',
        kendalaTambah: 'BISA_TAMBAH',
      },
    ];

    const qty = calculateNextPortions(window, {
      langkahPorsi: 1,
      bufferPersen: 10,
      langkahMulai: 3,
    });
    expect(qty.status).toBe('OK');
    expect(qty.avgQ).toBe(22.4);
    expect(qty.porsiBerikut).toBe(25);
    expect(qty.dasar.every((b) => b.sumberTool === 'hitung_porsi_berikut' && b.langkah === 3)).toBe(true);

    const price = evaluatePriceSignal(window, {
      hargaLama: 18000,
      stepHargaRp: 500,
      hpp: 10900,
      hasRecentPriceChange: false,
      hasRecentRejection: false,
      hppComplete: true,
    });
    expect(price.kekuatan).toBe('TIDAK_ADA');
    expect(price.hargaBaru).toBeNull();
  });

  it('EV-I Scenario B (SRS-02 5.3): TERBATAS_KAPASITAS (cap 20), habis siang -> porsi tetap 20, harga 18500 KUAT (margin 39.4% -> 41.1%)', () => {
    const window: HistoryWindowRow[] = [
      {
        tanggal: '2026-12-22',
        porsiDisiapkan: 20,
        porsiTerjual: 20,
        porsiSisa: 0,
        sellThroughPersen: 100,
        kehabisan: true,
        jamHabis: '13:00',
        kecepatanHabis: 0.3,
        pemintaTakTerlayani: 4,
        keluhanHarga: 'TIDAK_ADA',
        kendalaTambah: 'TERBATAS_KAPASITAS',
      },
      {
        tanggal: '2026-12-21',
        porsiDisiapkan: 20,
        porsiTerjual: 20,
        porsiSisa: 0,
        sellThroughPersen: 100,
        kehabisan: true,
        jamHabis: '14:00',
        kecepatanHabis: 0.4,
        pemintaTakTerlayani: 2,
        keluhanHarga: 'TIDAK_ADA',
        kendalaTambah: 'TERBATAS_KAPASITAS',
      },
      {
        tanggal: '2026-12-20',
        porsiDisiapkan: 20,
        porsiTerjual: 18,
        porsiSisa: 2,
        sellThroughPersen: 90,
        kehabisan: false,
        jamHabis: null,
        kecepatanHabis: null,
        pemintaTakTerlayani: 0,
        keluhanHarga: 'TIDAK_ADA',
        kendalaTambah: 'TERBATAS_KAPASITAS',
      },
      {
        tanggal: '2026-12-19',
        porsiDisiapkan: 20,
        porsiTerjual: 20,
        porsiSisa: 0,
        sellThroughPersen: 100,
        kehabisan: true,
        jamHabis: '13:30',
        kecepatanHabis: 0.35,
        pemintaTakTerlayani: 5,
        keluhanHarga: 'TIDAK_ADA',
        kendalaTambah: 'TERBATAS_KAPASITAS',
      },
      {
        tanggal: '2026-12-18',
        porsiDisiapkan: 20,
        porsiTerjual: 20,
        porsiSisa: 0,
        sellThroughPersen: 100,
        kehabisan: true,
        jamHabis: '13:00',
        kecepatanHabis: 0.3,
        pemintaTakTerlayani: 3,
        keluhanHarga: 'TIDAK_ADA',
        kendalaTambah: 'TERBATAS_KAPASITAS',
      },
    ];

    const qty = calculateNextPortions(window, {
      langkahPorsi: 1,
      bufferPersen: 10,
      kapasitasPorsi: 20,
    });
    expect(qty.porsiBerikut).toBe(20);
    expect(qty.cappedByKapasitas).toBe(true);

    const price = evaluatePriceSignal(window, {
      hargaLama: 18000,
      stepHargaRp: 500,
      hpp: 10900,
      hasRecentPriceChange: false,
      hasRecentRejection: false,
      hppComplete: true,
      langkahMulai: 4,
    });
    expect(price.kekuatan).toBe('KUAT');
    expect(price.hargaBaru).toBe(18500);
    expect(price.marginLamaPersen).toBe(39.4);
    expect(price.marginBaruPersen).toBe(41.1);
    expect(price.perubahanPersen).toBe(2.8);
    expect(price.dasarEvaluasi).toEqual({
      hariSejenis: 5,
      hariCepatHabis: 4,
      keluhanHarga: 'TIDAK_ADA',
      kendala: 'TERBATAS_KAPASITAS',
    });
  });

  it('EV-H Scenario C (SRS-02 5.3): Soto Ayam consistent leftovers (14,15,13,16,14 of 20) -> 16 portions, no price increase', () => {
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
      keluhanHarga: 'TIDAK_ADA',
      kendalaTambah: 'BISA_TAMBAH',
    }));

    expect(hasConsistentLeftovers(window)).toBe(true);

    const qty = calculateNextPortions(window, {
      langkahPorsi: 1,
      bufferPersen: 10,
    });
    expect(qty.avgQ).toBe(14.4);
    expect(qty.porsiBerikut).toBe(16);

    const price = evaluatePriceSignal(window, {
      hargaLama: 15000,
      stepHargaRp: 500,
      hasRecentPriceChange: false,
      hasRecentRejection: false,
      hppComplete: true,
    });
    expect(price.kekuatan).toBe('TIDAK_ADA');
  });

  it('EV-H edge cases: DATA_KURANG (<3 days), +-25% clamp, single anomaly stability, and oscillation damping', () => {
    const twoDays: HistoryWindowRow[] = [1, 2].map((i) => ({
      tanggal: `2026-12-2${i}`,
      porsiDisiapkan: 20,
      porsiTerjual: 20,
      porsiSisa: 0,
      sellThroughPersen: 100,
      kehabisan: true,
      jamHabis: '13:00',
      kecepatanHabis: 0.3,
      pemintaTakTerlayani: 2,
      keluhanHarga: 'TIDAK_ADA',
      kendalaTambah: 'BISA_TAMBAH',
    }));
    expect(selectSameDayWindow(twoDays).sufficient).toBe(false);
    expect(
      calculateNextPortions(twoDays, { langkahPorsi: 1, bufferPersen: 10 }).status,
    ).toBe('DATA_KURANG');

    // Clamp to +25% max when demand spikes huge
    const spikeWindow: HistoryWindowRow[] = [1, 2, 3].map((i) => ({
      tanggal: `2026-12-2${i}`,
      porsiDisiapkan: 20,
      porsiTerjual: 20,
      porsiSisa: 0,
      sellThroughPersen: 100,
      kehabisan: true,
      jamHabis: '11:00',
      kecepatanHabis: 0.1,
      pemintaTakTerlayani: 30,
      keluhanHarga: null,
      kendalaTambah: null,
    }));
    const clamped = calculateNextPortions(spikeWindow, {
      langkahPorsi: 1,
      bufferPersen: 10,
    });
    expect(clamped.porsiBerikut).toBe(25); // 1.25 * 20

    // Oscillation damping suppresses flip when avgQ delta <= 15%
    const oscWindow: HistoryWindowRow[] = [18, 19, 18].map((t, i) => ({
      tanggal: `2026-12-2${3 - i}`,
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
    const damped = calculateNextPortions(oscWindow, {
      langkahPorsi: 1,
      bufferPersen: 10,
      prevSaran: { nilaiLama: 22, nilaiBaru: 20 },
    });
    expect(damped.porsiBerikut).toBe(20);
    expect(damped.dampedByOscillation).toBe(true);
  });

  it('EV-I edge cases: keluhan BANYAK, 3+ days leftovers, cooldowns, HPP incomplete, pesaing cap, BE-09 revert/hold', () => {
    const baseWindow: HistoryWindowRow[] = [1, 2, 3, 4].map((i) => ({
      tanggal: `2026-12-2${5 - i}`,
      porsiDisiapkan: 20,
      porsiTerjual: 20,
      porsiSisa: 0,
      sellThroughPersen: 100,
      kehabisan: true,
      jamHabis: '13:00',
      kecepatanHabis: 0.3,
      pemintaTakTerlayani: 2,
      keluhanHarga: 'TIDAK_ADA',
      kendalaTambah: 'TERBATAS_KAPASITAS',
    }));

    expect(
      evaluatePriceSignal(
        [{ ...baseWindow[0], keluhanHarga: 'BANYAK' }, ...baseWindow.slice(1)],
        {
          hargaLama: 18000,
          stepHargaRp: 500,
          hasRecentPriceChange: false,
          hasRecentRejection: false,
          hppComplete: true,
        },
      ).kekuatan,
    ).toBe('TIDAK_ADA');

    // Consistent leftovers >= 3 days even if avg sell-through >= 90% blocks price increase
    const leftoverWindow = baseWindow.map((w, idx) =>
      idx < 3
        ? { ...w, porsiTerjual: 19, porsiSisa: 1, sellThroughPersen: 95, kehabisan: false, jamHabis: null, kecepatanHabis: null }
        : w,
    );
    expect(hasConsistentLeftovers(leftoverWindow)).toBe(true);
    expect(
      evaluatePriceSignal(leftoverWindow, {
        hargaLama: 18000,
        stepHargaRp: 500,
        hasRecentPriceChange: false,
        hasRecentRejection: false,
        hppComplete: true,
      }).kekuatan,
    ).toBe('TIDAK_ADA');

    // 14d cooldown, 7d rejection cooldown, HPP incomplete
    for (const flag of [
      { hasRecentPriceChange: true, hasRecentRejection: false, hppComplete: true },
      { hasRecentPriceChange: false, hasRecentRejection: true, hppComplete: true },
      { hasRecentPriceChange: false, hasRecentRejection: false, hppComplete: false },
    ]) {
      expect(
        evaluatePriceSignal(baseWindow, {
          hargaLama: 18000,
          stepHargaRp: 500,
          ...flag,
        }).kekuatan,
      ).toBe('TIDAK_ADA');
    }

    // Competitor reference price cap blocks increase when hargaLama already equals acuan
    expect(
      evaluatePriceSignal(baseWindow, {
        hargaLama: 18000,
        stepHargaRp: 500,
        hargaAcuanPesaing: 18000,
        hasRecentPriceChange: false,
        hasRecentRejection: false,
        hppComplete: true,
      }).kekuatan,
    ).toBe('TIDAK_ADA');

    // BE-09 post-price monitoring
    const drop = evaluatePostPriceImpactPure(
      20,
      [14, 15, 14, 15, 14].map((t) => ({ porsiTerjual: t, sellThroughPersen: (t / 20) * 100 })),
    );
    expect(drop.status).toBe('USUL_TURUN');

    const hold = evaluatePostPriceImpactPure(
      20,
      [19, 20, 18, 19, 20].map((t) => ({ porsiTerjual: t, sellThroughPersen: (t / 20) * 100 })),
    );
    expect(hold.status).toBe('BERTAHAN');
  });
});
