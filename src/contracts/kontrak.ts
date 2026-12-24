// DapurBijak / Siamu: kontrak API fitur agentic (SRS induk Bagian 7.4 dan SRS-02 0.1).
// Satu sumber untuk frontend dan backend.
// Konvensi: JSON camelCase; uang = bilangan bulat rupiah; tanggal = ISO 8601 (Asia/Jakarta, +07:00).

export type Risiko = 'R0' | 'R1' | 'R2';
export type ModeRun = 'AGEN' | 'ATURAN';
export type RunStatus =
  | 'BERJALAN'
  | 'MENUNGGU_APPROVAL'
  | 'MENUNGGU_JAWABAN'
  | 'SELESAI'
  | 'GAGAL'
  | 'DIBATASI'
  | 'DIBATALKAN';
export type ApprovalStatus =
  | 'DRAF'
  | 'MENUNGGU'
  | 'DISETUJUI'
  | 'DITOLAK'
  | 'KEDALUWARSA'
  | 'DIEKSEKUSI'
  | 'SELESAI'
  | 'GAGAL';
export type JenisApproval = 'KIRIM_PESANAN' | 'UBAH_HARGA' | 'PUBLIKASI_MENU';

export type KodeGalat =
  | 'TIDAK_LOGIN'
  | 'DILARANG'
  | 'VALIDASI'
  | 'TIDAK_DITEMUKAN'
  | 'RUN_AKTIF'
  | 'KONFLIK_VERSI'
  | 'APPROVAL_KEDALUWARSA'
  | 'APPROVAL_SUDAH_DIPUTUSKAN'
  | 'SESI_KEDALUWARSA'
  | 'JAWABAN_TIDAK_VALID'
  | 'BATAS_LANGKAH'
  | 'LLM_TIDAK_TERSEDIA'
  | 'VALIDATOR_MENOLAK'
  | 'BATAS_LAJU'
  | 'INTERNAL';

export interface Galat {
  kode: KodeGalat;
  pesan: string;
  rincian?: unknown;
}
export interface GalatResponse {
  error: Galat;
}
export interface Halaman<T> {
  data: T[];
  total: number;
  halaman: number;
  ukuran: number;
}

// ---------- Run agen ----------
export interface MulaiRunRequest {
  tujuan: 'SUSUN_MENU';
  tanggal: string; // 'YYYY-MM-DD', tanggal menu
  targetPorsi?: number; // bilangan bulat > 0
  catatan?: string; // maks 500 karakter
  mode?: ModeRun; // bawaan 'AGEN'
}
export interface MulaiRunResponse {
  runId: string;
  status: 'BERJALAN';
} // HTTP 202

export interface AngkaKunci {
  label: string;
  nilai: number;
  satuan: 'RUPIAH' | 'PERSEN' | 'PORSI';
}
export interface RingkasanRun {
  teks: string;
  angka: AngkaKunci[];
}

export interface Run {
  id: string;
  tujuan: 'SUSUN_MENU' | 'EVALUASI_HARIAN';
  tanggal: string;
  catatan?: string;
  mode: ModeRun;
  status: RunStatus;
  mulai: string;
  selesai?: string;
  jumlahLangkah: number;
  batasLangkah: number;
  rencanaMenuId?: string;
  approvalIds: string[];
  ringkasan?: RingkasanRun;
  galat?: Galat;
}

// ---------- Stream kejadian: GET /api/v1/agen/run/{id}/events (text/event-stream) ----------
// Setiap pesan SSE: `id: <nomor urut>`, `event: <nama>`, `data: <JSON>`. Ping tiap 15 detik.
export interface LangkahMulai {
  urutan: number;
  tipe: 'TOOL' | 'VALIDASI' | 'RINGKASAN';
  namaTool?: string;
  risiko?: Risiko;
  label: string; // teks Indonesia siap tampil
}
export interface LangkahSelesai {
  urutan: number;
  status: 'OK' | 'GALAT' | 'DITOLAK_VALIDATOR';
  hasilRingkas?: string;
  latensiMs: number;
}
export type KejadianRun =
  | { event: 'run.mulai'; data: { runId: string; mulai: string; simulasi?: boolean } }
  | { event: 'langkah.mulai'; data: LangkahMulai }
  | { event: 'langkah.selesai'; data: LangkahSelesai }
  | { event: 'rencana.diperbarui'; data: { rencanaMenuId: string; versi: number } }
  | { event: 'approval.dibuat'; data: { approvalId: string; jenis: JenisApproval; ringkasan: string } }
  | { event: 'run.akhir'; data: { status: RunStatus; ringkasan?: RingkasanRun; simulasi?: boolean } }
  | { event: 'run.gagal'; data: Galat }
  | { event: 'ping'; data: { waktuServer: string } };

// ---------- Approval ----------
export interface Peringatan {
  kode:
    | 'PERUBAHAN_HARGA_BESAR'
    | 'HPP_TIDAK_LENGKAP'
    | 'MARGIN_DI_BAWAH_TARGET'
    | 'HARGA_SUPPLIER_KEDALUWARSA';
  pesan: string;
}
export interface BuktiAngka {
  label: string;
  nilai: number;
  satuan: 'RUPIAH' | 'PERSEN' | 'PORSI' | 'KG' | 'LITER' | 'PCS';
  sumberTool: string;
  langkah: number; // urutan langkah run yang menghasilkan angka ini
}
export interface OpsiSupplier {
  supplierId: string;
  namaSupplier: string;
  hargaSatuan: number;
  minOrder: number;
  leadTimeHari: number;
  dipilih: boolean;
}
export interface PayloadKirimPesanan {
  pesananId: string;
  supplier: { id: string; nama: string };
  tanggalDibutuhkan: string;
  baris: {
    bahanId: string;
    namaBahan: string;
    qty: number;
    satuan: string;
    hargaSatuan: number;
    subtotal: number;
  }[];
  total: number;
  perbandingan: { bahanId: string; namaBahan: string; opsi: OpsiSupplier[] }[];
}
export interface PayloadUbahHarga {
  resepId: string;
  namaMenu: string;
  hargaLama: number;
  hargaBaru: number;
  hpp: number;
  marginLamaPersen: number;
  marginBaruPersen: number;
  perubahanPersen: number;
  dasarEvaluasi?: {
    hariSejenis: number;
    hariCepatHabis: number;
    keluhanHarga: string;
    kendala: string;
  };
}
export interface PayloadPublikasiMenu {
  rencanaMenuId: string;
  tanggal: string;
  teksWa: string; // memuat penanda {{harga:<resepId>}}; jangan dihapus
  teksStory: string;
  item: { resepId: string; nama: string; harga: number }[];
}
export type PayloadApproval =
  | PayloadKirimPesanan
  | PayloadUbahHarga
  | PayloadPublikasiMenu;

export interface Approval<P extends PayloadApproval = PayloadApproval> {
  id: string;
  runId: string;
  jenis: JenisApproval;
  tingkatRisiko: 'R2';
  status: ApprovalStatus;
  versi: number;
  ringkasan: string;
  peringatan: Peringatan[];
  buktiAngka: BuktiAngka[];
  payload: P;
  hashPayload: string;
  dibuatPada: string;
  kedaluwarsaPada: string;
  waktuServer: string; // dipakai untuk hitung mundur, bukan jam perangkat
  diputuskanOleh?: string;
  diputuskanPada?: string;
  alasanTolak?: string;
  hasilEksekusi?: { status: 'OK' | 'GALAT'; pesan?: string; waktu: string };
}

export interface SetujuiRequest {
  versi: number;
}
export interface TolakRequest {
  versi: number;
  alasan?: string;
}
export type Perubahan =
  | {
      jenis: 'KIRIM_PESANAN';
      baris: { bahanId: string; qty: number }[];
      supplierId?: string;
    }
  | { jenis: 'UBAH_HARGA'; hargaBaru: number }
  | { jenis: 'PUBLIKASI_MENU'; teksWa: string; teksStory: string };
export interface UbahRequest {
  versi: number;
  perubahan: Perubahan;
}
// 200 untuk setujui/tolak/ubah: Approval terbaru. Setujui: status 'DISETUJUI' lalu poll sampai akhir.
// 409 KONFLIK_VERSI: rincian = Approval terbaru. 422 VALIDATOR_MENOLAK: rincian = { bidang: pesan }.
