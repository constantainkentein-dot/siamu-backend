export type ToolRiskLevel = 'R0' | 'R1' | 'R2';

export interface ToolPolicyMetadata {
  id: string;
  risk: ToolRiskLevel;
  category:
    | 'stock'
    | 'recipe'
    | 'hpp'
    | 'menu'
    | 'supplier'
    | 'approval'
    | 'evaluasi'
    | 'research';
  requiresValidator?: 'menu' | 'teks' | 'nota' | 'pertanyaan';
  description: string;
}

/**
 * Authoritative tool risk registry (SRS 4.2 & 4.3).
 * The LLM never decides tool risk levels; unknown tools are rejected by PolicyEngineService (FR-AGN-02).
 */
export const TOOL_REGISTRY: Record<string, ToolPolicyMetadata> = {
  baca_stok: {
    id: 'baca_stok',
    risk: 'R0',
    category: 'stock',
    description: 'Membaca ringkasan stok dan batch aktif berdasarkan FEFO',
  },
  baca_batch_hampir_kedaluwarsa: {
    id: 'baca_batch_hampir_kedaluwarsa',
    risk: 'R0',
    category: 'stock',
    description: 'Membaca batch hampir kedaluwarsa beserta nilai rupiah',
  },
  ekstrak_nota: {
    id: 'ekstrak_nota',
    risk: 'R1',
    category: 'stock',
    requiresValidator: 'nota',
    description: 'Menyimpan hasil ekstraksi nota sebagai draf menunggu konfirmasi',
  },
  baca_resep: {
    id: 'baca_resep',
    risk: 'R0',
    category: 'recipe',
    description: 'Membaca daftar menu dan komposisi resep aktif',
  },
  hitung_hpp: {
    id: 'hitung_hpp',
    risk: 'R0',
    category: 'hpp',
    description: 'Menghitung HPP per porsi secara deterministik di backend',
  },
  hitung_margin: {
    id: 'hitung_margin',
    risk: 'R0',
    category: 'hpp',
    description: 'Menghitung margin nominal dan persen secara deterministik',
  },
  hitung_harga_usulan: {
    id: 'hitung_harga_usulan',
    risk: 'R0',
    category: 'hpp',
    description: 'Menghitung harga jual usulan sesuai target margin dan pembulatan',
  },
  cek_kelayakan_menu: {
    id: 'cek_kelayakan_menu',
    risk: 'R0',
    category: 'menu',
    description: 'Memeriksa kelayakan porsi menu dengan simulasi FEFO dan nilai terselamatkan',
  },
  baca_riwayat_penjualan: {
    id: 'baca_riwayat_penjualan',
    risk: 'R0',
    category: 'menu',
    description: 'Membaca riwayat pemakaian/penjualan menu harian untuk konteks permintaan',
  },
  simpan_rencana_menu: {
    id: 'simpan_rencana_menu',
    risk: 'R1',
    category: 'menu',
    requiresValidator: 'menu',
    description: 'Menyimpan draf rencana menu harian setelah lolos validator deterministik',
  },
  buat_teks_menu: {
    id: 'buat_teks_menu',
    risk: 'R1',
    category: 'menu',
    requiresValidator: 'teks',
    description: 'Membuat draf teks menu WhatsApp/Story dengan validasi harga dan klaim',
  },
  hitung_kebutuhan_belanja: {
    id: 'hitung_kebutuhan_belanja',
    risk: 'R0',
    category: 'supplier',
    description: 'Menghitung kekurangan bahan berdasarkan rencana menu dan stok minimum',
  },
  bandingkan_harga_supplier: {
    id: 'bandingkan_harga_supplier',
    risk: 'R0',
    category: 'supplier',
    description: 'Membandingkan opsi supplier (termurah per item vs satu supplier)',
  },
  buat_draft_pesanan: {
    id: 'buat_draft_pesanan',
    risk: 'R1',
    category: 'supplier',
    description: 'Membuat draf pesanan pembelian ke supplier (status draft)',
  },
  kirim_pesanan_supplier: {
    id: 'kirim_pesanan_supplier',
    risk: 'R2',
    category: 'approval',
    description: 'Mengajukan permintaan approval untuk mengirim pesanan ke supplier',
  },
  terapkan_harga_jual: {
    id: 'terapkan_harga_jual',
    risk: 'R2',
    category: 'approval',
    description: 'Mengajukan permintaan approval perubahan harga jual menu',
  },
  publikasikan_menu: {
    id: 'publikasikan_menu',
    risk: 'R2',
    category: 'approval',
    description: 'Mengajukan permintaan approval publikasi teks menu WhatsApp/Story',
  },
  cari_celah_data: {
    id: 'cari_celah_data',
    risk: 'R0',
    category: 'evaluasi',
    description: 'Membaca daftar celah data evaluasi harian (SRS-02 FR-PTN-07)',
  },
  tanya_pemilik: {
    id: 'tanya_pemilik',
    risk: 'R1',
    category: 'evaluasi',
    requiresValidator: 'pertanyaan',
    description: 'Menyusun sesi kuesioner adaptif untuk celah data tervalidasi katalog',
  },
  hitung_evaluasi_harian: {
    id: 'hitung_evaluasi_harian',
    risk: 'R0',
    category: 'evaluasi',
    description: 'Menghitung metrik BE-01..BE-05 secara deterministik',
  },
  hitung_porsi_berikut: {
    id: 'hitung_porsi_berikut',
    risk: 'R0',
    category: 'evaluasi',
    description: 'Menghitung saran target_porsi_berikut secara deterministik (BE-04)',
  },
  hitung_sinyal_harga: {
    id: 'hitung_sinyal_harga',
    risk: 'R0',
    category: 'evaluasi',
    description: 'Menghitung sinyal kenaikan harga dan batas aturan secara deterministik (BE-06..07)',
  },
  simpan_saran_penyesuaian: {
    id: 'simpan_saran_penyesuaian',
    risk: 'R1',
    category: 'evaluasi',
    description: 'Menyimpan saran kuantitas (DRAF) dan mengajukan R2 harga ke Approval Center',
  },
  riset_web: {
    id: 'riset_web',
    risk: 'R0',
    category: 'research',
    description: 'Mencari referensi pasar/resep eksternal lewat webSearchTool (<untrusted_data>)',
  },
  baca_halaman_web: {
    id: 'baca_halaman_web',
    risk: 'R0',
    category: 'research',
    description: 'Membaca konten halaman web publik dengan proteksi SSRF dan sanitasi (<untrusted_data>)',
  },
  cari_gambar_makanan: {
    id: 'cari_gambar_makanan',
    risk: 'R0',
    category: 'research',
    description: 'Mencari foto makanan nyata dari Wikipedia/Wikimedia Commons untuk menu dan riset web',
  },
  tanya_pemilik_rencana: {
    id: 'tanya_pemilik_rencana',
    risk: 'R1',
    category: 'menu',
    requiresValidator: 'pertanyaan',
    description: 'Mengajukan pertanyaan terstruktur warung (menu, porsi, modal per porsi, bahan, margin) dan menjeda run',
  },
  hitung_hpp_perencanaan: {
    id: 'hitung_hpp_perencanaan',
    risk: 'R0',
    category: 'hpp',
    description: 'Menghitung HPP perencanaan & margin deterministik dari stok DB dan/atau modal perkiraan pemilik',
  },
  buat_draf_resep: {
    id: 'buat_draf_resep',
    risk: 'R1',
    category: 'recipe',
    description: 'Menyusun draf resep terstruktur (komposisi, langkah masak, foto referensi) berdasarkan stok FEFO/tema',
  },
};
