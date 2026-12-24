import type { BuktiAngka } from '../../contracts/kontrak.js';
import type {
  CalculateNextPortionsOptions,
  CalculateNextPortionsResult,
  DailyItemMetricsInput,
  DailyItemMetricsResult,
  EvaluatePriceSignalOptions,
  EvaluatePriceSignalResult,
  HistoryWindowRow,
  KeluhanHargaNilai,
  KendalaTambahNilai,
  PostPriceImpactResult,
} from './evaluator.types.js';

function roundHalfUpDecimals(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function toMinutes(timeStr: string): number {
  const [h, m] = timeStr.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * BE-05: Kecepatan habis f = (jam habis - jam buka) / (jam tutup - jam buka), clamped to [0, 1].
 */
export function computeSellOutSpeed(
  jamHabis: string,
  jamBuka: string,
  jamTutup: string,
): number {
  const open = toMinutes(jamBuka);
  const close = toMinutes(jamTutup);
  const soldOut = toMinutes(jamHabis);
  if (close <= open) return 1;
  const raw = (soldOut - open) / (close - open);
  return roundHalfUpDecimals(Math.min(1, Math.max(0, raw)), 3);
}

/**
 * BE-01, BE-02, BE-05: Pure computation of daily item metrics.
 */
export function computeDailyItemMetrics(
  input: DailyItemMetricsInput,
): DailyItemMetricsResult {
  const disiapkan = Math.max(0, Math.round(input.porsiDisiapkan));
  const terjual = Math.max(0, Math.min(disiapkan, Math.round(input.porsiTerjual)));
  const sisa = Math.max(0, disiapkan - terjual);
  const sellThroughPersen =
    disiapkan > 0 ? roundHalfUpDecimals((terjual / disiapkan) * 100, 2) : 0;
  const kehabisan = sisa === 0 || Boolean(input.kehabisan);
  const peminta = kehabisan ? Math.max(0, Math.round(input.pemintaTakTerlayani ?? 0)) : 0;
  const jamHabis = kehabisan ? (input.jamHabis ?? null) : null;
  const kecepatanHabis =
    kehabisan && jamHabis
      ? computeSellOutSpeed(jamHabis, input.jamBuka, input.jamTutup)
      : null;

  return {
    porsiDisiapkan: disiapkan,
    porsiTerjual: terjual,
    porsiSisa: sisa,
    sellThroughPersen,
    kehabisan,
    jamHabis,
    kecepatanHabis,
    pemintaTakTerlayani: peminta,
    permintaanTeramati: kehabisan ? terjual + peminta : terjual,
  };
}

/**
 * BE-03: Filter same-day window, max 5 latest days, min 3 days required.
 */
export function selectSameDayWindow<T extends { tanggal: string }>(
  rowsDesc: T[],
  maxDays = 5,
  minDays = 3,
): { sufficient: boolean; window: T[] } {
  const window = rowsDesc.slice(0, maxDays);
  return {
    sufficient: window.length >= minDays,
    window,
  };
}

/**
 * BE-08: Consistent leftovers when average sell-through < 80% OR leftovers occur in >= 3 days of the window.
 */
export function hasConsistentLeftovers(window: HistoryWindowRow[]): boolean {
  if (window.length === 0) return false;
  const avgSellThrough =
    window.reduce((sum, w) => sum + w.sellThroughPersen, 0) / window.length;
  const daysWithLeftovers = window.filter((w) => w.porsiSisa > 0).length;
  return avgSellThrough < 80 || daysWithLeftovers >= 3;
}

/**
 * BE-03, BE-04, BE-08, BE-11, FR-KTS-04, FR-KTS-05:
 * Deterministic calculation for target_porsi_berikut.
 */
export function calculateNextPortions(
  window: HistoryWindowRow[],
  opts: CalculateNextPortionsOptions,
): CalculateNextPortionsResult {
  const baseStep = opts.langkahMulai ?? 1;
  if (window.length < 3) {
    return {
      status: 'DATA_KURANG',
      porsiBerikut: null,
      dLast: window[0]?.porsiDisiapkan ?? null,
      avgQ: 0,
      avgSellThrough: 0,
      minBound: 0,
      maxBound: 0,
      cappedByKapasitas: false,
      dampedByOscillation: false,
      alasan: `Data hari sejenis baru ${window.length} dari minimal 3 hari yang dibutuhkan.`,
      dasar: [
        {
          label: 'Hari sejenis tersedia',
          nilai: window.length,
          satuan: 'PORSI',
          sumberTool: 'hitung_porsi_berikut',
          langkah: baseStep,
        },
      ],
    };
  }

  const dLast = window[0].porsiDisiapkan;
  const qValues = window.map((w) =>
    w.kehabisan ? w.porsiTerjual + w.pemintaTakTerlayani : w.porsiTerjual,
  );
  const avgQ = qValues.reduce((sum, q) => sum + q, 0) / qValues.length;
  const rawWithBuffer = avgQ * (1 + opts.bufferPersen / 100);
  const step = Math.max(1, opts.langkahPorsi);
  const stepped = Math.ceil(rawWithBuffer / step) * step;

  const minBound = Math.max(1, Math.ceil(0.75 * dLast));
  const maxBound = Math.max(minBound, Math.floor(1.25 * dLast));
  let porsiBerikut = Math.min(maxBound, Math.max(minBound, stepped));

  let cappedByKapasitas = false;
  if (
    opts.kapasitasPorsi !== null &&
    opts.kapasitasPorsi !== undefined &&
    opts.kapasitasPorsi >= 1 &&
    porsiBerikut > opts.kapasitasPorsi
  ) {
    porsiBerikut = Math.floor(opts.kapasitasPorsi);
    cappedByKapasitas = true;
  }

  let dampedByOscillation = false;
  if (opts.prevSaran) {
    const prevDir = Math.sign(
      opts.prevSaran.nilaiBaru - opts.prevSaran.nilaiLama,
    );
    const currDir = Math.sign(porsiBerikut - dLast);
    const diffRatio = dLast > 0 ? Math.abs(avgQ - dLast) / dLast : 0;
    if (
      prevDir !== 0 &&
      currDir !== 0 &&
      prevDir !== currDir &&
      diffRatio <= 0.15
    ) {
      porsiBerikut = dLast;
      dampedByOscillation = true;
    }
  }

  const avgSellThrough =
    window.reduce((sum, w) => sum + w.sellThroughPersen, 0) / window.length;

  const roundedAvgQ = roundHalfUpDecimals(avgQ, 2);
  const roundedAvgSellThrough = roundHalfUpDecimals(avgSellThrough, 1);

  const alasan =
    porsiBerikut > dLast
      ? `Rata-rata permintaan teramati ${roundHalfUpDecimals(avgQ, 1)} porsi (> stok ${dLast}); disarankan naik ke ${porsiBerikut} porsi.`
      : porsiBerikut < dLast
        ? `Rata-rata sell-through ${roundedAvgSellThrough}% dengan sisa konsisten; disarankan turun ke ${porsiBerikut} porsi.`
        : cappedByKapasitas
          ? `Permintaan rata-rata ${roundHalfUpDecimals(avgQ, 1)} porsi, namun dibatasi kapasitas ${opts.kapasitasPorsi} porsi sehingga porsi tetap ${dLast}.`
          : `Porsi tetap ${dLast} porsi (dibatasi peredam osilasi atau sudah sesuai rata-rata permintaan).`;

  const dasar: BuktiAngka[] = [
    {
      label: 'Rata-rata permintaan teramati',
      nilai: roundedAvgQ,
      satuan: 'PORSI',
      sumberTool: 'hitung_porsi_berikut',
      langkah: baseStep,
    },
    {
      label: 'Rata-rata sell-through',
      nilai: roundedAvgSellThrough,
      satuan: 'PERSEN',
      sumberTool: 'hitung_porsi_berikut',
      langkah: baseStep,
    },
    {
      label: 'Target porsi usulan',
      nilai: porsiBerikut,
      satuan: 'PORSI',
      sumberTool: 'hitung_porsi_berikut',
      langkah: baseStep,
    },
  ];

  return {
    status: 'OK',
    porsiBerikut,
    dLast,
    avgQ: roundedAvgQ,
    avgSellThrough: roundedAvgSellThrough,
    minBound,
    maxBound,
    cappedByKapasitas,
    dampedByOscillation,
    alasan,
    dasar,
  };
}

/**
 * BE-06, BE-07, BE-08, BE-10: Deterministic price opportunity signal and proposed price.
 */
export function evaluatePriceSignal(
  window: HistoryWindowRow[],
  opts: EvaluatePriceSignalOptions,
): EvaluatePriceSignalResult {
  const baseStep = opts.langkahMulai ?? 1;
  const latestKendala: KendalaTambahNilai =
    window.find((w) => w.kendalaTambah !== null)?.kendalaTambah ?? 'TIDAK_TAHU';
  const latestKeluhan: KeluhanHargaNilai =
    window.find((w) => w.keluhanHarga !== null)?.keluhanHarga ?? 'TIDAK_TAHU';

  const makeEmpty = (reason: string, fastDays = 0): EvaluatePriceSignalResult => ({
    kekuatan: 'TIDAK_ADA',
    hargaBaru: null,
    marginLamaPersen:
      opts.hpp !== null && opts.hpp !== undefined && opts.hargaLama > 0
        ? roundHalfUpDecimals(
            ((opts.hargaLama - opts.hpp) / opts.hargaLama) * 100,
            1,
          )
        : null,
    marginBaruPersen: null,
    perubahanPersen: null,
    alasan: reason,
    dasar: [],
    dasarEvaluasi: {
      hariSejenis: window.length,
      hariCepatHabis: fastDays,
      keluhanHarga: latestKeluhan,
      kendala: latestKendala,
    },
  });

  if (window.length < 3) return makeEmpty('Data hari sejenis kurang dari 3');
  if (opts.hasRecentPriceChange) {
    return makeEmpty('Masa jeda 14 hari pasca perubahan harga');
  }
  if (opts.hasRecentRejection) {
    return makeEmpty('Usulan harga ditolak dalam 7 hari terakhir');
  }
  if (!opts.hppComplete) return makeEmpty('HPP belum lengkap');
  if (window.some((w) => w.keluhanHarga === 'BANYAK')) {
    return makeEmpty('Terdapat keluhan harga BANYAK', 0);
  }
  if (hasConsistentLeftovers(window)) {
    return makeEmpty('Menu masih memiliki sisa konsisten pada jendela evaluasi');
  }

  const avgSellThrough =
    window.reduce((sum, w) => sum + w.sellThroughPersen, 0) / window.length;
  if (avgSellThrough < 90) {
    return makeEmpty('Rata-rata sell-through di bawah 90%');
  }

  const isLimited =
    latestKendala === 'TERBATAS_BAHAN' ||
    latestKendala === 'TERBATAS_KAPASITAS';
  const threshold = isLimited ? 0.6 : 0.4;

  const fastDays = window.filter(
    (w) =>
      w.kehabisan &&
      w.kecepatanHabis !== null &&
      w.kecepatanHabis <= threshold,
  ).length;

  if (fastDays < 3) {
    return makeEmpty(
      `Hanya ${fastDays} hari habis cepat (ambang <= ${threshold})`,
      fastDays,
    );
  }

  const kekuatan = fastDays >= 4 ? 'KUAT' : 'SEDANG';
  const stepRp = Math.max(1, opts.stepHargaRp);
  const maxAllowed = Math.floor(opts.hargaLama * 1.1);

  let candidate = opts.hargaLama + stepRp;
  if (candidate > maxAllowed) {
    candidate = Math.floor(maxAllowed / stepRp) * stepRp;
  }
  if (
    opts.hargaAcuanPesaing !== null &&
    opts.hargaAcuanPesaing !== undefined &&
    candidate > opts.hargaAcuanPesaing
  ) {
    candidate = Math.floor(opts.hargaAcuanPesaing / stepRp) * stepRp;
  }

  if (candidate <= opts.hargaLama) {
    return makeEmpty(
      'Kenaikan melebihi batas 10% atau harga acuan pesaing',
      fastDays,
    );
  }

  const roundedAvgSellThrough = roundHalfUpDecimals(avgSellThrough, 1);
  const perubahanPersen =
    opts.hargaLama > 0
      ? roundHalfUpDecimals(
          ((candidate - opts.hargaLama) / opts.hargaLama) * 100,
          1,
        )
      : 0;
  const marginLamaPersen =
    opts.hpp !== null && opts.hpp !== undefined && opts.hargaLama > 0
      ? roundHalfUpDecimals(
          ((opts.hargaLama - opts.hpp) / opts.hargaLama) * 100,
          1,
        )
      : null;
  const marginBaruPersen =
    opts.hpp !== null && opts.hpp !== undefined && candidate > 0
      ? roundHalfUpDecimals(((candidate - opts.hpp) / candidate) * 100, 1)
      : null;

  const dasar: BuktiAngka[] = [
    {
      label: 'Rata-rata sell-through',
      nilai: roundedAvgSellThrough,
      satuan: 'PERSEN',
      sumberTool: 'hitung_sinyal_harga',
      langkah: baseStep,
    },
    {
      label: 'Hari habis cepat',
      nilai: fastDays,
      satuan: 'PORSI',
      sumberTool: 'hitung_sinyal_harga',
      langkah: baseStep,
    },
    {
      label: 'Harga usulan baru',
      nilai: candidate,
      satuan: 'RUPIAH',
      sumberTool: 'hitung_sinyal_harga',
      langkah: baseStep,
    },
  ];
  if (marginBaruPersen !== null) {
    dasar.push({
      label: 'Proyeksi margin baru',
      nilai: marginBaruPersen,
      satuan: 'PERSEN',
      sumberTool: 'hitung_sinyal_harga',
      langkah: baseStep,
    });
  }

  return {
    kekuatan,
    hargaBaru: candidate,
    marginLamaPersen,
    marginBaruPersen,
    perubahanPersen,
    alasan: `Menu habis cepat pada ${fastDays} dari ${window.length} hari sejenis (sell-through ${roundedAvgSellThrough}%, kendala ${latestKendala}).`,
    dasar,
    dasarEvaluasi: {
      hariSejenis: window.length,
      hariCepatHabis: fastDays,
      keluhanHarga: latestKeluhan,
      kendala: latestKendala,
    },
  };
}

/**
 * BE-09: Post-price-change monitoring across 5 same-type days after price change.
 */
export function evaluatePostPriceImpactPure(
  avgTerjualSebelum: number,
  afterWindow: Array<{ porsiTerjual: number; sellThroughPersen: number }>,
): PostPriceImpactResult {
  if (afterWindow.length < 5) {
    return {
      status: 'BELUM_CUKUP',
      avgTerjualSebelum: roundHalfUpDecimals(avgTerjualSebelum, 2),
      avgTerjualSesudah: 0,
      avgSellThroughSesudah: 0,
      dropRatio: 0,
      alasan: `Baru ${afterWindow.length} dari 5 hari sejenis untuk evaluasi dampak harga.`,
    };
  }

  const avgSesudah =
    afterWindow.reduce((sum, i) => sum + i.porsiTerjual, 0) / afterWindow.length;
  const avgSellThrough =
    afterWindow.reduce((sum, i) => sum + i.sellThroughPersen, 0) /
    afterWindow.length;

  const dropRatio =
    avgTerjualSebelum > 0
      ? (avgTerjualSebelum - avgSesudah) / avgTerjualSebelum
      : 0;

  const shouldRevert = dropRatio >= 0.2 || avgSellThrough < 80;
  return {
    status: shouldRevert ? 'USUL_TURUN' : 'BERTAHAN',
    avgTerjualSebelum: roundHalfUpDecimals(avgTerjualSebelum, 2),
    avgTerjualSesudah: roundHalfUpDecimals(avgSesudah, 2),
    avgSellThroughSesudah: roundHalfUpDecimals(avgSellThrough, 1),
    dropRatio: roundHalfUpDecimals(dropRatio, 3),
    alasan: shouldRevert
      ? `Penjualan turun ${roundHalfUpDecimals(dropRatio * 100, 1)}% (sell-through ${roundHalfUpDecimals(avgSellThrough, 1)}%); disarankan kembali ke harga lama.`
      : 'Harga baru bertahan dengan baik dalam 5 hari sejenis.',
  };
}
