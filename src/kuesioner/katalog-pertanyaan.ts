import { sanitizeUntrustedData } from '../agent/agent.context.js';
import type {
  KodePertanyaan,
  OpsiPertanyaan,
  PeranPenjawab,
  Pertanyaan,
  TipePertanyaan,
} from '../contracts/kontrak-evaluasi.js';

export interface CatalogRule {
  kode: KodePertanyaan;
  tipe: TipePertanyaan;
  peran: PeranPenjawab;
  opsiBaku?: OpsiPertanyaan[];
  skalaBaku?: {
    min: number;
    maks: number;
    labelMin?: string;
    labelMaks?: string;
    labels?: Record<number, string>;
  };
}

export const KENDALA_TAMBAH_OPSI: OpsiPertanyaan[] = [
  { nilai: 'BISA_TAMBAH', label: 'Bisa ditambah' },
  { nilai: 'TERBATAS_BAHAN', label: 'Terbatas bahan' },
  { nilai: 'TERBATAS_KAPASITAS', label: 'Terbatas kompor/tenaga' },
  { nilai: 'TIDAK_TAHU', label: 'Tidak tahu' },
];

export const KELUHAN_HARGA_OPSI: OpsiPertanyaan[] = [
  { nilai: 'TIDAK_ADA', label: 'Tidak ada' },
  { nilai: 'SEDIKIT', label: 'Sedikit' },
  { nilai: 'BANYAK', label: 'Banyak' },
  { nilai: 'TIDAK_TAHU', label: 'Tidak tahu' },
];

export const KATALOG_PERTANYAAN: Record<KodePertanyaan, CatalogRule> = {
  PORSI_SISA: { kode: 'PORSI_SISA', tipe: 'ANGKA', peran: 'SEMUA' },
  KEHABISAN: { kode: 'KEHABISAN', tipe: 'YA_TIDAK', peran: 'SEMUA' },
  JAM_HABIS: { kode: 'JAM_HABIS', tipe: 'WAKTU', peran: 'SEMUA' },
  PEMINTA_TAK_TERLAYANI: {
    kode: 'PEMINTA_TAK_TERLAYANI',
    tipe: 'ANGKA',
    peran: 'SEMUA',
  },
  KELUHAN_HARGA: {
    kode: 'KELUHAN_HARGA',
    tipe: 'PILIHAN_TUNGGAL',
    peran: 'PEMILIK',
    opsiBaku: KELUHAN_HARGA_OPSI,
  },
  KENDALA_TAMBAH: {
    kode: 'KENDALA_TAMBAH',
    tipe: 'PILIHAN_TUNGGAL',
    peran: 'PEMILIK',
    opsiBaku: KENDALA_TAMBAH_OPSI,
  },
  TARGET_PORSI: { kode: 'TARGET_PORSI', tipe: 'ANGKA', peran: 'PEMILIK' },
  TAKARAN_BAHAN: { kode: 'TAKARAN_BAHAN', tipe: 'ANGKA', peran: 'PEMILIK' },
  CATATAN: { kode: 'CATATAN', tipe: 'TEKS_PENDEK', peran: 'SEMUA' },
  FOKUS_MENU: { kode: 'FOKUS_MENU', tipe: 'PILIHAN_TUNGGAL', peran: 'PEMILIK' },
  MODAL_PER_PORSI: { kode: 'MODAL_PER_PORSI', tipe: 'ANGKA', peran: 'PEMILIK' },
  BAHAN_UTAMA: { kode: 'BAHAN_UTAMA', tipe: 'PILIHAN_GANDA', peran: 'PEMILIK' },
  TARGET_MARGIN: { kode: 'TARGET_MARGIN', tipe: 'ANGKA', peran: 'PEMILIK' },
  HARGA_BAHAN_BELI: { kode: 'HARGA_BAHAN_BELI', tipe: 'ANGKA', peran: 'PEMILIK' },
};

export interface EvaluationGap {
  kode: KodePertanyaan;
  resepId: string;
  namaMenu: string;
  porsiDisiapkan: number;
  rondeDisarankan: 1 | 2;
}

export interface CatalogHydrationContext {
  jamBuka: string;
  jamTutup: string;
  itemsByMenuId: Map<
    string,
    {
      menuId: string;
      namaMenu: string;
      porsiDisiapkan: number;
    }
  >;
}

const CONTROL_CHARS_REGEX = /[\x00-\x1F\x7F]/g;

export function stripControlChars(value: string): string {
  return value.replace(CONTROL_CHARS_REGEX, ' ').replace(/\s+/g, ' ').trim();
}

export function sanitizeFreeTextAnswer(
  raw: string,
  maxLength = 140,
): { cleanText: string; wrappedForModel: string } {
  const cleanText = stripControlChars(raw).slice(0, maxLength);
  const sanitized = sanitizeUntrustedData(cleanText, 'catatan');
  return {
    cleanText,
    wrappedForModel: sanitized.wrapped,
  };
}

/**
 * Backend owns question `tipe`, `peran`, `opsi`, `angka.{min,maks,langkah,satuan}`,
 * `waktu.{min,maks}`, `skala`, and `teksPendek` bounds. LLM only supplies `kode`,
 * `resepId`, `teks`, and `alasan` (closing schema-based prompt injection).
 */
export function hydrateQuestionFromCatalog(
  proposal: {
    id?: string;
    kode: KodePertanyaan;
    teks: string;
    alasan: string;
    wajib?: boolean;
    resepId?: string;
    bahanId?: string;
  },
  ctx: CatalogHydrationContext,
): Pertanyaan {
  const rule = KATALOG_PERTANYAAN[proposal.kode];
  const teks = stripControlChars(proposal.teks).slice(0, 140);
  const alasan = stripControlChars(proposal.alasan).slice(0, 200);
  const item = proposal.resepId
    ? ctx.itemsByMenuId.get(proposal.resepId)
    : undefined;

  const base: Pertanyaan = {
    id:
      proposal.id?.trim().slice(0, 80) ||
      `q-${proposal.kode.toLowerCase()}-${(proposal.resepId ?? 'umum').slice(0, 8)}`,
    kode: proposal.kode,
    tipe: rule.tipe,
    teks,
    alasan,
    wajib:
      proposal.kode === 'PORSI_SISA' ||
      proposal.kode === 'KENDALA_TAMBAH' ||
      proposal.kode === 'KELUHAN_HARGA'
        ? (proposal.wajib ?? true)
        : Boolean(proposal.wajib),
    peran: rule.peran,
    ...(proposal.resepId ? { resepId: proposal.resepId } : {}),
    ...(proposal.bahanId ? { bahanId: proposal.bahanId } : {}),
  };

  if (proposal.kode === 'PORSI_SISA') {
    const maks = Math.max(0, item?.porsiDisiapkan ?? 500);
    base.angka = { min: 0, maks, langkah: 1, satuan: 'porsi' };
    base.bawaan = 0;
  } else if (proposal.kode === 'PEMINTA_TAK_TERLAYANI') {
    base.angka = { min: 0, maks: 100, langkah: 1, satuan: 'orang' };
    base.bawaan = 0;
  } else if (proposal.kode === 'TARGET_PORSI') {
    base.angka = { min: 1, maks: 500, langkah: 1, satuan: 'porsi' };
  } else if (proposal.kode === 'TAKARAN_BAHAN') {
    base.angka = { min: 0.1, maks: 50000, langkah: 1 };
  } else if (proposal.kode === 'JAM_HABIS') {
    base.waktu = { min: ctx.jamBuka, maks: ctx.jamTutup };
  } else if (rule.opsiBaku) {
    base.opsi = rule.opsiBaku.map((opt) => ({ ...opt }));
  } else if (proposal.kode === 'CATATAN') {
    base.teksPendek = {
      maxLength: 140,
      placeholder: 'Opsional: catatan operasional hari ini (maks 140 karakter)',
    };
  }

  return base;
}

/**
 * Deterministic Lapis-3 fallback builder (SRS-02 FR-PTN-01..07):
 * constructs bounded questions straight from DB data gaps with zero LLM dependency.
 */
export function buildDeterministicFallbackQuestions(
  gaps: EvaluationGap[],
  ctx: CatalogHydrationContext & { tanggal: string; maxQuestions?: number },
): Pertanyaan[] {
  const limit = Math.min(ctx.maxQuestions ?? 5, 5);
  const out: Pertanyaan[] = [];

  for (const gap of gaps) {
    if (out.length >= limit) break;
    const shortId = gap.resepId.slice(0, 8);

    if (gap.kode === 'PORSI_SISA') {
      out.push(
        hydrateQuestionFromCatalog(
          {
            id: `q-sisa-${shortId}`,
            kode: 'PORSI_SISA',
            teks: `Berapa porsi sisa ${gap.namaMenu} (${ctx.tanggal})?`,
            alasan: 'Menghitung porsi terjual dari porsi disiapkan.',
            wajib: true,
            resepId: gap.resepId,
          },
          ctx,
        ),
      );
    } else if (gap.kode === 'KEHABISAN') {
      out.push(
        hydrateQuestionFromCatalog(
          {
            id: `q-habis-${shortId}`,
            kode: 'KEHABISAN',
            teks: `Apakah ${gap.namaMenu} kehabisan sebelum tutup (${ctx.tanggal})?`,
            alasan: 'Mengetahui apakah ada permintaan yang tidak terlayani.',
            wajib: false,
            resepId: gap.resepId,
          },
          ctx,
        ),
      );
    } else if (gap.kode === 'JAM_HABIS') {
      out.push(
        hydrateQuestionFromCatalog(
          {
            id: `q-jam-${shortId}`,
            kode: 'JAM_HABIS',
            teks: `Jika habis, ${gap.namaMenu} habis jam berapa?`,
            alasan: 'Menilai kecepatan habis untuk peluang penyesuaian harga.',
            wajib: false,
            resepId: gap.resepId,
          },
          ctx,
        ),
      );
    } else if (gap.kode === 'PEMINTA_TAK_TERLAYANI') {
      out.push(
        hydrateQuestionFromCatalog(
          {
            id: `q-peminta-${shortId}`,
            kode: 'PEMINTA_TAK_TERLAYANI',
            teks: `Perkiraan berapa orang mencari ${gap.namaMenu} tapi kehabisan?`,
            alasan: 'Permintaan saat habis tidak terlihat dari catatan penjualan.',
            wajib: false,
            resepId: gap.resepId,
          },
          ctx,
        ),
      );
    } else if (gap.kode === 'KENDALA_TAMBAH') {
      out.push(
        hydrateQuestionFromCatalog(
          {
            id: `q-kendala-${shortId}`,
            kode: 'KENDALA_TAMBAH',
            teks: `Apakah porsi ${gap.namaMenu} bisa ditambah?`,
            alasan: 'Menentukan saran tambah porsi atau penyesuaian harga.',
            wajib: true,
            resepId: gap.resepId,
          },
          ctx,
        ),
      );
    } else if (gap.kode === 'KELUHAN_HARGA') {
      out.push(
        hydrateQuestionFromCatalog(
          {
            id: `q-keluhan-${shortId}`,
            kode: 'KELUHAN_HARGA',
            teks: `Ada keluhan harga mahal untuk ${gap.namaMenu}?`,
            alasan: 'Kenaikan harga tidak disarankan bila banyak keberatan.',
            wajib: true,
            resepId: gap.resepId,
          },
          ctx,
        ),
      );
    } else if (gap.kode === 'CATATAN') {
      out.push(
        hydrateQuestionFromCatalog(
          {
            id: `q-catatan-${shortId}`,
            kode: 'CATATAN',
            teks: `Ada catatan singkat tentang operasional hari ini (${ctx.tanggal})?`,
            alasan: 'Konteks tambahan non-numerik dari lapangan (opsional).',
            wajib: false,
          },
          ctx,
        ),
      );
    }
  }

  return out;
}
