// DapurBijak / Siamu: kontrak modul Evaluasi Harian Adaptif (SRS-02 0.1 + penyelarasan FE).
// Melengkapi kontrak.ts. Satu sumber kontrak tipe & endpoint untuk frontend dan backend.
//
// Catatan Integrasi Penting:
// 1. `resepId` berkorespondensi 1:1 dengan `Menu.id` (UUID).
// 2. Saran jenis `HARGA` otomatis membuat `PermintaanUbahHarga` + `Approval` (`jenis: 'ubah_harga'`)
//    di `/api/v1/approval`, sehingga `approvalId` langsung terisi dan muncul di Approval Center.
// 3. Saran jenis `KUANTITAS` bukan aksi R2 (`DRAF`) dan diterapkan lewat `POST /api/v1/evaluasi/saran/:id/terapkan`.
// 4. Stream SSE dibuka via `fetch()` dengan header `Authorization: Bearer <JWT>` dan `Last-Event-ID`.

import type { BuktiAngka, KejadianRun, RingkasanRun } from './kontrak.js';

export type TipePertanyaan =
  | 'PILIHAN_TUNGGAL'
  | 'PILIHAN_GANDA'
  | 'ANGKA'
  | 'YA_TIDAK'
  | 'WAKTU'
  | 'SKALA'
  | 'TEKS_PENDEK';

export type KodePertanyaan =
  | 'PORSI_SISA'
  | 'KEHABISAN'
  | 'JAM_HABIS'
  | 'PEMINTA_TAK_TERLAYANI'
  | 'KELUHAN_HARGA'
  | 'KENDALA_TAMBAH'
  | 'TARGET_PORSI'
  | 'TAKARAN_BAHAN'
  | 'CATATAN'
  | 'FOKUS_MENU'
  | 'MODAL_PER_PORSI'
  | 'BAHAN_UTAMA'
  | 'TARGET_MARGIN'
  | 'HARGA_BAHAN_BELI';

export type PeranPenjawab = 'SEMUA' | 'PEMILIK';

export type NilaiJawabanTerisi = string | number | boolean | string[];
export type NilaiJawaban = NilaiJawabanTerisi | null;
export type StatusJawabanItem = 'DIJAWAB' | 'TIDAK_TAHU' | 'LEWATI';

export type JawabanItem =
  | { pertanyaanId: string; status: 'DIJAWAB'; nilai: NilaiJawabanTerisi }
  | { pertanyaanId: string; status: 'TIDAK_TAHU' }
  | { pertanyaanId: string; status: 'LEWATI' };

export type DrafJawabanItem =
  | { status: 'DIJAWAB'; nilai: NilaiJawabanTerisi }
  | { status: 'TIDAK_TAHU' }
  | { status: 'LEWATI' };

export interface OpsiPertanyaan {
  nilai: string;
  label: string;
}

export interface Pertanyaan {
  id: string;
  kode: KodePertanyaan; // dari katalog server; menentukan bidang data tujuan jawaban
  tipe: TipePertanyaan;
  teks: string; // maks 140 karakter, teks polos
  alasan: string; // maks 200 karakter, ditampilkan sebagai "kenapa ditanya?"
  wajib: boolean;
  peran: PeranPenjawab;
  /** Berkorespondensi 1:1 dengan `Menu.id` (UUID). */
  resepId?: string;
  bahanId?: string;
  opsi?: OpsiPertanyaan[]; // PILIHAN_*: 2 sampai 6 opsi, label maks 40 karakter
  angka?: { min: number; maks: number; langkah: number; satuan?: string };
  waktu?: { min: string; maks: string }; // 'HH:mm'
  skala?: {
    min: number;
    maks: number;
    labelMin?: string;
    labelMaks?: string;
    labels?: Record<number, string>;
  };
  teksPendek?: { maxLength: number; placeholder?: string };
  bawaan?: NilaiJawaban;
}

export type StatusSesi = 'DIAJUKAN' | 'DIJAWAB' | 'DILEWATI' | 'KEDALUWARSA';

export interface SesiPertanyaan {
  id: string;
  evaluasiId: string;
  runId: string;
  ronde: number; // 1 atau 2
  maksRonde: number; // bawaan 2
  versi: number; // optimistic locking
  status: StatusSesi;
  pertanyaan: Pertanyaan[]; // maks 5
  draf: Record<string, DrafJawabanItem>; // kunci: pertanyaanId
  dibuatPada: string;
  kedaluwarsaPada: string;
  waktuServer: string;
}

export interface JawabRequest {
  versi?: number;
  jawaban: JawabanItem[];
}
// PATCH .../draf memakai bentuk yang sama. POST .../jawab wajib memakai header Idempotency-Key.

export type StatusEvaluasi =
  | 'BERJALAN'
  | 'MENUNGGU_JAWABAN'
  | 'SELESAI'
  | 'DATA_KURANG'
  | 'GAGAL';
export type KeluhanHarga = 'TIDAK_ADA' | 'SEDIKIT' | 'BANYAK' | 'TIDAK_TAHU';
export type KendalaTambah =
  | 'BISA_TAMBAH'
  | 'TERBATAS_BAHAN'
  | 'TERBATAS_KAPASITAS'
  | 'TIDAK_TAHU';

export interface ItemEvaluasi {
  /** Berkorespondensi 1:1 dengan `Menu.id` (UUID). */
  resepId: string;
  namaMenu: string;
  porsiDisiapkan: number;
  porsiTerjual: number;
  porsiSisa: number;
  sellThroughPersen: number;
  kehabisan: boolean;
  jamHabis?: string;
  kecepatanHabis?: number; // 0..1 dari jam operasional
  pemintaTakTerlayani?: number;
  keluhanHarga?: KeluhanHarga;
  kendalaTambah?: KendalaTambah;
}

export type JenisSaran = 'KUANTITAS' | 'HARGA';
export type StatusSaran =
  | 'DRAF'
  | 'DITERAPKAN'
  | 'DIABAIKAN'
  | 'MENUNGGU_APPROVAL'
  | 'DITOLAK'
  | 'KEDALUWARSA';

export interface SaranPenyesuaian {
  id: string;
  evaluasiId: string;
  /** Berkorespondensi 1:1 dengan `Menu.id` (UUID). */
  resepId: string;
  namaMenu: string;
  jenis: JenisSaran;
  nilaiLama: number;
  nilaiBaru: number;
  satuan: 'PORSI' | 'RUPIAH';
  kekuatan?: 'KUAT' | 'SEDANG'; // hanya untuk saran HARGA
  alasan: string; // kalimat dari agen; angka sudah divalidasi
  dasar: BuktiAngka[];
  peringatan: string[];
  status: StatusSaran;
  /** Terisi otomatis untuk saran `HARGA` (langsung tercatat di `/api/v1/approval`). */
  approvalId?: string;
}

export interface Evaluasi {
  id: string;
  tanggal: string;
  tipeHari: 'KERJA' | 'AKHIR_PEKAN' | 'LIBUR';
  status: StatusEvaluasi;
  runId: string;
  sesiAktifId?: string;
  ronde: number;
  maksRonde: number;
  versi: number;
  simulasi: boolean;
  item: ItemEvaluasi[];
  saran: SaranPenyesuaian[];
  ringkasan?: RingkasanRun;
}

export interface EvaluasiAktifResponse {
  evaluasi: Evaluasi | null;
  sesiAktif: SesiPertanyaan | null;
  waktuServer: string;
}

export interface MulaiEvaluasiRequest {
  tanggal: string;
  pemicu: 'MANUAL' | 'AKHIR_HARI' | 'SETELAH_NOTA';
  tipeHari?: 'KERJA' | 'AKHIR_PEKAN' | 'LIBUR';
  modeDemo?: boolean;
}

export interface MulaiEvaluasiResponse {
  evaluasiId: string;
  runId: string;
} // HTTP 202

export type KejadianEvaluasi =
  | {
      event: 'pertanyaan.diajukan';
      data: { sesiId: string; ronde: number; maksRonde: number; jumlah: number };
    }
  | { event: 'evaluasi.diperbarui'; data: { evaluasiId: string } }
  | {
      event: 'saran.dibuat';
      data: { saranId: string; jenis: JenisSaran; approvalId?: string };
    };

export type KejadianStream = KejadianRun | KejadianEvaluasi;

export const EVALUASI_ENDPOINTS = {
  mulai: '/api/v1/evaluasi',
  aktif: '/api/v1/evaluasi/aktif',
  detail: (id: string) => `/api/v1/evaluasi/${id}`,
  stream: (runId: string) => `/api/v1/agen/run/${runId}/events`,
  sesi: (sesiId: string) => `/api/v1/evaluasi/sesi/${sesiId}`,
  draf: (sesiId: string) => `/api/v1/evaluasi/sesi/${sesiId}/draf`,
  jawab: (sesiId: string) => `/api/v1/evaluasi/sesi/${sesiId}/jawab`,
  terapkanSaran: (saranId: string) => `/api/v1/evaluasi/saran/${saranId}/terapkan`,
  abaikanSaran: (saranId: string) => `/api/v1/evaluasi/saran/${saranId}/abaikan`,
  pengaturan: '/api/v1/warung/pengaturan-evaluasi',
} as const;
