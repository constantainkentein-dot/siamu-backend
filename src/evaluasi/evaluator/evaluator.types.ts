import type { BuktiAngka } from '../../contracts/kontrak.js';

export type TipeHari = 'KERJA' | 'AKHIR_PEKAN' | 'LIBUR';
export type KeluhanHargaNilai = 'TIDAK_ADA' | 'SEDIKIT' | 'BANYAK' | 'TIDAK_TAHU';
export type KendalaTambahNilai =
  | 'BISA_TAMBAH'
  | 'TERBATAS_BAHAN'
  | 'TERBATAS_KAPASITAS'
  | 'TIDAK_TAHU';

export interface HistoryWindowRow {
  tanggal: string;
  porsiDisiapkan: number;
  porsiTerjual: number;
  porsiSisa: number;
  sellThroughPersen: number;
  kehabisan: boolean;
  jamHabis: string | null;
  kecepatanHabis: number | null;
  pemintaTakTerlayani: number;
  keluhanHarga: KeluhanHargaNilai | null;
  kendalaTambah: KendalaTambahNilai | null;
}

export interface DailyItemMetricsInput {
  porsiDisiapkan: number;
  porsiTerjual: number;
  kehabisan?: boolean | null;
  jamHabis?: string | null;
  jamBuka: string;
  jamTutup: string;
  pemintaTakTerlayani?: number | null;
}

export interface DailyItemMetricsResult {
  porsiDisiapkan: number;
  porsiTerjual: number;
  porsiSisa: number;
  sellThroughPersen: number;
  kehabisan: boolean;
  jamHabis: string | null;
  kecepatanHabis: number | null;
  pemintaTakTerlayani: number;
  permintaanTeramati: number;
}

export interface CalculateNextPortionsOptions {
  langkahPorsi: number;
  bufferPersen: number;
  kapasitasPorsi?: number | null;
  prevSaran?: { nilaiLama: number; nilaiBaru: number } | null;
  langkahMulai?: number;
}

export interface CalculateNextPortionsResult {
  status: 'OK' | 'DATA_KURANG';
  porsiBerikut: number | null;
  dLast: number | null;
  avgQ: number;
  avgSellThrough: number;
  minBound: number;
  maxBound: number;
  cappedByKapasitas: boolean;
  dampedByOscillation: boolean;
  alasan: string;
  dasar: BuktiAngka[];
}

export interface EvaluatePriceSignalOptions {
  hargaLama: number;
  stepHargaRp: number;
  hpp?: number | null;
  hargaAcuanPesaing?: number | null;
  hasRecentPriceChange: boolean;
  hasRecentRejection: boolean;
  hppComplete: boolean;
  langkahMulai?: number;
}

export interface EvaluatePriceSignalResult {
  kekuatan: 'KUAT' | 'SEDANG' | 'TIDAK_ADA';
  hargaBaru: number | null;
  marginLamaPersen: number | null;
  marginBaruPersen: number | null;
  perubahanPersen: number | null;
  alasan: string;
  dasar: BuktiAngka[];
  dasarEvaluasi: {
    hariSejenis: number;
    hariCepatHabis: number;
    keluhanHarga: KeluhanHargaNilai;
    kendala: KendalaTambahNilai;
  };
}

export interface PostPriceImpactResult {
  status: 'BELUM_CUKUP' | 'BERTAHAN' | 'USUL_TURUN';
  avgTerjualSebelum: number;
  avgTerjualSesudah: number;
  avgSellThroughSesudah: number;
  dropRatio: number;
  alasan: string;
}
