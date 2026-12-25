import { DomainException } from '../../common/exceptions/domain.exception.js';
import type {
  JawabanItem,
  NilaiJawabanTerisi,
  OpsiPertanyaan,
  Pertanyaan,
} from '../../contracts/kontrak-evaluasi.js';
import {
  neutralizeInjectionText,
  sanitizeUntrustedData,
} from '../agent.context.js';

export type PlanningKodePertanyaan =
  | 'FOKUS_MENU'
  | 'TARGET_PORSI'
  | 'MODAL_PER_PORSI'
  | 'BAHAN_UTAMA'
  | 'HARGA_BAHAN_BELI'
  | 'TARGET_MARGIN'
  | 'CATATAN';

export const PLANNING_QUESTION_CODES: readonly PlanningKodePertanyaan[] = [
  'FOKUS_MENU',
  'TARGET_PORSI',
  'MODAL_PER_PORSI',
  'BAHAN_UTAMA',
  'HARGA_BAHAN_BELI',
  'TARGET_MARGIN',
  'CATATAN',
];

export interface PlanningCatalogMenu {
  id: string;
  nama: string;
  hargaJual: number;
  estimasiHpp?: number | null;
}

export interface PlanningCatalogBahan {
  id: string;
  nama: string;
  satuanDasar: string;
  stokTersedia: number;
  hargaRataRp?: number | null;
  hampirKedaluwarsa?: boolean;
}

export interface PlanningCatalogContext {
  menus: PlanningCatalogMenu[];
  bahanStok: PlanningCatalogBahan[];
  langkahPorsi: number;
  targetMarginPct: number;
  tujuan: string;
  targetPorsiSudahAda?: number;
  catatanSudahAda?: string;
}

export interface LlmPlanningQuestionProposal {
  kode: PlanningKodePertanyaan;
  teks: string;
  alasan: string;
  wajib?: boolean;
}

export interface ValidatedPlanningAnswerItem {
  pertanyaanId: string;
  kode: PlanningKodePertanyaan;
  status: 'DIJAWAB' | 'TIDAK_TAHU' | 'LEWATI';
  nilai: NilaiJawabanTerisi | null;
  wrappedForModel?: string;
}

export interface ParsedPlanningAnswers {
  fokusMenuId?: string;
  namaMenuDipilih?: string;
  buatMenuBaru: boolean;
  targetPorsi?: number;
  modalPerPorsiRp: number | null;
  tidakTahuModal: boolean;
  bahanIdsDipilih: string[];
  bahanNamaTambahan: string[];
  hargaBahanBeliRp: number | null;
  targetMarginPct?: number;
  hargaJualTargetRp?: number | null;
  catatanTambahan?: string;
}

const CONTROL_AND_HTML_REGEX = /<[^>]*>|[\x00-\x1F\x7F]/g;

function cleanPlainText(raw: string, maxLen: number): string {
  const withoutTags = raw.replace(CONTROL_AND_HTML_REGEX, ' ');
  const neutralized = neutralizeInjectionText(withoutTags);
  return neutralized.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function formatShortLabel(raw: string, maxLen = 40): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1).trim()}…`;
}

export const PLANNING_KATALOG: Record<
  PlanningKodePertanyaan,
  {
    defaultTeks: string;
    defaultAlasan: string;
    defaultWajib: boolean;
  }
> = {
  FOKUS_MENU: {
    defaultTeks: 'Menu makanan apa yang ingin disiapkan di warung?',
    defaultAlasan:
      'Menentukan resep, kebutuhan bahan, dan acuan harga jual yang tepat.',
    defaultWajib: true,
  },
  TARGET_PORSI: {
    defaultTeks: 'Berapa porsi makanan yang ingin dimasak?',
    defaultAlasan:
      'Menghitung total modal produksi dan kecukupan stok bahan di warung.',
    defaultWajib: true,
  },
  MODAL_PER_PORSI: {
    defaultTeks: 'Berapa perkiraan modal bahan untuk 1 porsi menu ini?',
    defaultAlasan:
      'Menjaga perhitungan HPP dan margin tetap akurat sesuai kondisi belanja warung.',
    defaultWajib: true,
  },
  BAHAN_UTAMA: {
    defaultTeks: 'Bahan utama apa saja yang akan dipakai untuk menu ini?',
    defaultAlasan:
      'Mencocokkan pemakaian stok warung (prioritas FEFO) dan kebutuhan belanja.',
    defaultWajib: true,
  },
  HARGA_BAHAN_BELI: {
    defaultTeks: 'Berapa harga beli bahan utama yang belum tercatat di stok?',
    defaultAlasan:
      'Menghitung HPP dari bahan yang belum memiliki catatan harga beli di sistem.',
    defaultWajib: false,
  },
  TARGET_MARGIN: {
    defaultTeks: 'Berapa target margin keuntungan per porsi yang diinginkan?',
    defaultAlasan:
      'Menentukan saran harga jual yang sehat tanpa merugikan warung.',
    defaultWajib: true,
  },
  CATATAN: {
    defaultTeks: 'Ada bahan tambahan atau catatan khusus untuk menu ini?',
    defaultAlasan:
      'Menampung varian bumbu, kendala dapur, atau patokan harga jual pesaing.',
    defaultWajib: false,
  },
};

function hydrateSinglePlanningQuestion(
  proposal: LlmPlanningQuestionProposal,
  idx: number,
  ctx: PlanningCatalogContext,
): Pertanyaan {
  const kode = proposal.kode;
  const spec = PLANNING_KATALOG[kode];
  const teks = cleanPlainText(proposal.teks || spec.defaultTeks, 140) || spec.defaultTeks;
  const alasan = cleanPlainText(proposal.alasan || spec.defaultAlasan, 200) || spec.defaultAlasan;
  const id = `plan_${kode.toLowerCase()}_${idx + 1}`;
  const stepPorsi = Math.max(1, ctx.langkahPorsi || 1);

  if (kode === 'FOKUS_MENU') {
    if (ctx.menus.length > 0) {
      const opsi: OpsiPertanyaan[] = [
        ...ctx.menus.slice(0, 5).map((m) => ({
          nilai: m.id,
          label: formatShortLabel(m.nama, 40),
        })),
        { nilai: '__MENU_BARU__', label: 'Menu baru / kreasi dari stok' },
      ];
      return {
        id,
        kode,
        tipe: 'PILIHAN_TUNGGAL',
        teks,
        alasan,
        wajib: proposal.wajib ?? spec.defaultWajib,
        peran: 'PEMILIK',
        opsi,
      };
    }
    return {
      id,
      kode,
      tipe: 'TEKS_PENDEK',
      teks,
      alasan,
      wajib: proposal.wajib ?? spec.defaultWajib,
      peran: 'PEMILIK',
      teksPendek: {
        maxLength: 100,
        placeholder: 'Contoh: Ayam Geprek Sambal Matah',
      },
    };
  }

  if (kode === 'TARGET_PORSI') {
    return {
      id,
      kode,
      tipe: 'ANGKA',
      teks,
      alasan,
      wajib: proposal.wajib ?? spec.defaultWajib,
      peran: 'PEMILIK',
      angka: { min: 1, maks: 500, langkah: stepPorsi, satuan: 'porsi' },
      ...(ctx.targetPorsiSudahAda ? { bawaan: ctx.targetPorsiSudahAda } : {}),
    };
  }

  if (kode === 'MODAL_PER_PORSI') {
    const matchedMenu = findMentionedMenu(ctx.tujuan, ctx.menus);
    const bawaanHpp =
      matchedMenu?.estimasiHpp && matchedMenu.estimasiHpp > 0
        ? Math.round(matchedMenu.estimasiHpp)
        : undefined;
    return {
      id,
      kode,
      tipe: 'ANGKA',
      teks,
      alasan,
      wajib: proposal.wajib ?? spec.defaultWajib,
      peran: 'PEMILIK',
      angka: { min: 1000, maks: 250_000, langkah: 500, satuan: 'Rp' },
      ...(bawaanHpp ? { bawaan: bawaanHpp } : {}),
    };
  }

  if (kode === 'BAHAN_UTAMA') {
    if (ctx.bahanStok.length > 0) {
      const sorted = [...ctx.bahanStok].sort(
        (a, b) => Number(Boolean(b.hampirKedaluwarsa)) - Number(Boolean(a.hampirKedaluwarsa)),
      );
      const opsi: OpsiPertanyaan[] = sorted.slice(0, 6).map((b) => ({
        nilai: b.id,
        label: formatShortLabel(
          `${b.nama} (${Math.round(b.stokTersedia)}${b.satuanDasar === 'gram' ? 'g' : b.satuanDasar})`,
          40,
        ),
      }));
      return {
        id,
        kode,
        tipe: 'PILIHAN_GANDA',
        teks,
        alasan,
        wajib: proposal.wajib ?? spec.defaultWajib,
        peran: 'PEMILIK',
        opsi,
      };
    }
    return {
      id,
      kode,
      tipe: 'TEKS_PENDEK',
      teks,
      alasan,
      wajib: proposal.wajib ?? spec.defaultWajib,
      peran: 'PEMILIK',
      teksPendek: {
        maxLength: 200,
        placeholder: 'Contoh: Ayam fillet 150g, beras 150g, cabai rawit',
      },
    };
  }

  if (kode === 'HARGA_BAHAN_BELI') {
    return {
      id,
      kode,
      tipe: 'ANGKA',
      teks,
      alasan,
      wajib: proposal.wajib ?? spec.defaultWajib,
      peran: 'PEMILIK',
      angka: { min: 500, maks: 500_000, langkah: 500, satuan: 'Rp' },
    };
  }

  if (kode === 'TARGET_MARGIN') {
    const defaultMargin = Math.min(80, Math.max(10, Math.round(ctx.targetMarginPct || 35)));
    return {
      id,
      kode,
      tipe: 'ANGKA',
      teks,
      alasan,
      wajib: proposal.wajib ?? spec.defaultWajib,
      peran: 'PEMILIK',
      angka: { min: 10, maks: 80, langkah: 5, satuan: '%' },
      bawaan: defaultMargin,
    };
  }

  return {
    id,
    kode: 'CATATAN',
    tipe: 'TEKS_PENDEK',
    teks,
    alasan,
    wajib: proposal.wajib ?? false,
    peran: 'PEMILIK',
    teksPendek: {
      maxLength: 160,
      placeholder:
        'Contoh: tambah cabai rawit, tingkat pedas sedang, atau harga jual Rp15.000',
    },
  };
}

function findMentionedMenu(
  tujuan: string,
  menus: PlanningCatalogMenu[],
): PlanningCatalogMenu | undefined {
  const lower = tujuan.toLowerCase();
  return menus.find((m) => lower.includes(m.nama.toLowerCase()));
}

/**
 * Layer 1+2 validation for LLM-proposed warung planning questions:
 * backend retains strict control of `id`, `tipe`, `opsi`, `angka` bounds, and `teksPendek`.
 * Ensures core HPP questions (TARGET_PORSI, MODAL_PER_PORSI, BAHAN_UTAMA, TARGET_MARGIN)
 * are always covered (up to 5 questions total).
 */
export function buildValidatedPlanningQuestions(
  llmItems: LlmPlanningQuestionProposal[],
  ctx: PlanningCatalogContext,
): Pertanyaan[] {
  const deduped: LlmPlanningQuestionProposal[] = [];
  const seenCodes = new Set<PlanningKodePertanyaan>();

  for (const item of llmItems) {
    if (!PLANNING_QUESTION_CODES.includes(item.kode)) continue;
    if (seenCodes.has(item.kode)) continue;
    seenCodes.add(item.kode);
    deduped.push(item);
  }

  const requiredCores: PlanningKodePertanyaan[] = [
    ...(ctx.targetPorsiSudahAda ? [] : (['TARGET_PORSI'] as const)),
    'MODAL_PER_PORSI',
    'BAHAN_UTAMA',
    'TARGET_MARGIN',
  ];

  for (const coreCode of requiredCores) {
    if (!seenCodes.has(coreCode) && deduped.length < 5) {
      seenCodes.add(coreCode);
      deduped.push({
        kode: coreCode,
        teks: PLANNING_KATALOG[coreCode].defaultTeks,
        alasan: PLANNING_KATALOG[coreCode].defaultAlasan,
        wajib: PLANNING_KATALOG[coreCode].defaultWajib,
      });
    }
  }

  return deduped
    .slice(0, 5)
    .map((item, idx) => hydrateSinglePlanningQuestion(item, idx, ctx));
}

/**
 * Layer 2/3 deterministic warung planning question builder (zero LLM dependency).
 */
export function buildDeterministicPlanningQuestions(
  ctx: PlanningCatalogContext,
): Pertanyaan[] {
  const proposals: LlmPlanningQuestionProposal[] = [];
  const matchedMenu = findMentionedMenu(ctx.tujuan, ctx.menus);

  if (!matchedMenu) {
    proposals.push({
      kode: 'FOKUS_MENU',
      teks: PLANNING_KATALOG.FOKUS_MENU.defaultTeks,
      alasan: PLANNING_KATALOG.FOKUS_MENU.defaultAlasan,
      wajib: true,
    });
  }

  if (!ctx.targetPorsiSudahAda) {
    proposals.push({
      kode: 'TARGET_PORSI',
      teks: PLANNING_KATALOG.TARGET_PORSI.defaultTeks,
      alasan: PLANNING_KATALOG.TARGET_PORSI.defaultAlasan,
      wajib: true,
    });
  }

  proposals.push({
    kode: 'MODAL_PER_PORSI',
    teks: PLANNING_KATALOG.MODAL_PER_PORSI.defaultTeks,
    alasan: PLANNING_KATALOG.MODAL_PER_PORSI.defaultAlasan,
    wajib: true,
  });

  proposals.push({
    kode: 'BAHAN_UTAMA',
    teks: PLANNING_KATALOG.BAHAN_UTAMA.defaultTeks,
    alasan: PLANNING_KATALOG.BAHAN_UTAMA.defaultAlasan,
    wajib: true,
  });

  proposals.push({
    kode: 'TARGET_MARGIN',
    teks: PLANNING_KATALOG.TARGET_MARGIN.defaultTeks,
    alasan: PLANNING_KATALOG.TARGET_MARGIN.defaultAlasan,
    wajib: true,
  });

  if (proposals.length < 5) {
    proposals.push({
      kode: 'CATATAN',
      teks: PLANNING_KATALOG.CATATAN.defaultTeks,
      alasan: PLANNING_KATALOG.CATATAN.defaultAlasan,
      wajib: false,
    });
  }

  return proposals
    .slice(0, 5)
    .map((p, idx) => hydrateSinglePlanningQuestion(p, idx, ctx));
}

export function validateAndNormalizePlanningAnswers(
  pertanyaanList: Pertanyaan[],
  jawabanList: JawabanItem[],
): ValidatedPlanningAnswerItem[] {
  const byId = new Map<string, Pertanyaan>(pertanyaanList.map((p) => [p.id, p]));
  const seen = new Set<string>();
  const validated: ValidatedPlanningAnswerItem[] = [];

  for (const item of jawabanList) {
    const q = byId.get(item.pertanyaanId);
    if (!q) {
      throw new DomainException(
        'VALIDATION_FAILED',
        `Pertanyaan '${item.pertanyaanId}' tidak ditemukan pada sesi ini`,
      );
    }
    if (seen.has(item.pertanyaanId)) {
      throw new DomainException(
        'VALIDATION_FAILED',
        `Duplikasi jawaban untuk pertanyaan '${item.pertanyaanId}'`,
      );
    }
    seen.add(item.pertanyaanId);

    const kode = q.kode as PlanningKodePertanyaan;

    if (item.status === 'TIDAK_TAHU' || item.status === 'LEWATI') {
      validated.push({
        pertanyaanId: item.pertanyaanId,
        kode,
        status: item.status,
        nilai: null,
      });
      continue;
    }

    const val = item.nilai;

    if (q.tipe === 'ANGKA') {
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        throw new DomainException(
          'VALIDATION_FAILED',
          `Jawaban '${q.teks}' harus berupa angka`,
        );
      }
      if (q.angka) {
        if (val < q.angka.min || val > q.angka.maks) {
          throw new DomainException(
            'VALIDATION_FAILED',
            `Nilai untuk '${q.teks}' harus antara ${q.angka.min} dan ${q.angka.maks}`,
          );
        }
      }
      validated.push({
        pertanyaanId: item.pertanyaanId,
        kode,
        status: 'DIJAWAB',
        nilai: val,
      });
      continue;
    }

    if (q.tipe === 'PILIHAN_TUNGGAL') {
      if (typeof val !== 'string' || !val.trim()) {
        throw new DomainException(
          'VALIDATION_FAILED',
          `Pilihan untuk '${q.teks}' tidak valid`,
        );
      }
      const allowed = new Set((q.opsi ?? []).map((o) => o.nilai));
      if (allowed.size > 0 && !allowed.has(val)) {
        throw new DomainException(
          'VALIDATION_FAILED',
          `Opsi '${val}' tidak valid untuk '${q.teks}'`,
        );
      }
      validated.push({
        pertanyaanId: item.pertanyaanId,
        kode,
        status: 'DIJAWAB',
        nilai: val,
      });
      continue;
    }

    if (q.tipe === 'PILIHAN_GANDA') {
      if (!Array.isArray(val) || val.length === 0) {
        throw new DomainException(
          'VALIDATION_FAILED',
          `Pilih minimal satu opsi untuk '${q.teks}'`,
        );
      }
      const allowed = new Set((q.opsi ?? []).map((o) => o.nilai));
      for (const entry of val) {
        if (typeof entry !== 'string' || (allowed.size > 0 && !allowed.has(entry))) {
          throw new DomainException(
            'VALIDATION_FAILED',
            `Opsi '${String(entry)}' tidak valid untuk '${q.teks}'`,
          );
        }
      }
      validated.push({
        pertanyaanId: item.pertanyaanId,
        kode,
        status: 'DIJAWAB',
        nilai: val,
      });
      continue;
    }

    if (q.tipe === 'YA_TIDAK') {
      if (typeof val !== 'boolean') {
        throw new DomainException(
          'VALIDATION_FAILED',
          `Jawaban '${q.teks}' harus berupa Ya/Tidak`,
        );
      }
      validated.push({
        pertanyaanId: item.pertanyaanId,
        kode,
        status: 'DIJAWAB',
        nilai: val,
      });
      continue;
    }

    // TEKS_PENDEK
    if (typeof val !== 'string') {
      throw new DomainException(
        'VALIDATION_FAILED',
        `Jawaban '${q.teks}' harus berupa teks`,
      );
    }
    const maxLen = q.teksPendek?.maxLength ?? 160;
    const stripped = val.replace(CONTROL_AND_HTML_REGEX, ' ').trim().slice(0, maxLen);
    const sanitized = sanitizeUntrustedData(stripped, 'catatan');
    validated.push({
      pertanyaanId: item.pertanyaanId,
      kode,
      status: 'DIJAWAB',
      nilai: sanitized.neutralizedText,
      wrappedForModel: sanitized.wrapped,
    });
  }

  return validated;
}

export function parsePlanningAnswers(
  pertanyaanList: Pertanyaan[],
  validatedAnswers: ValidatedPlanningAnswerItem[],
  ctx: PlanningCatalogContext,
): ParsedPlanningAnswers {
  const result: ParsedPlanningAnswers = {
    buatMenuBaru: false,
    modalPerPorsiRp: null,
    tidakTahuModal: false,
    bahanIdsDipilih: [],
    bahanNamaTambahan: [],
    hargaBahanBeliRp: null,
  };

  const menuById = new Map(ctx.menus.map((m) => [m.id, m]));
  const bahanById = new Map(ctx.bahanStok.map((b) => [b.id, b]));
  const qById = new Map(pertanyaanList.map((q) => [q.id, q]));

  for (const ans of validatedAnswers) {
    const q = qById.get(ans.pertanyaanId);
    if (!q) continue;

    if (ans.kode === 'FOKUS_MENU') {
      if (ans.status === 'DIJAWAB' && typeof ans.nilai === 'string') {
        if (ans.nilai === '__MENU_BARU__') {
          result.buatMenuBaru = true;
        } else if (menuById.has(ans.nilai)) {
          const menu = menuById.get(ans.nilai)!;
          result.fokusMenuId = menu.id;
          result.namaMenuDipilih = menu.nama;
        } else {
          result.buatMenuBaru = true;
          result.namaMenuDipilih = ans.nilai.trim();
        }
      }
      continue;
    }

    if (ans.kode === 'TARGET_PORSI') {
      if (ans.status === 'DIJAWAB' && typeof ans.nilai === 'number') {
        result.targetPorsi = Math.round(ans.nilai);
      }
      continue;
    }

    if (ans.kode === 'MODAL_PER_PORSI') {
      if (ans.status === 'DIJAWAB' && typeof ans.nilai === 'number') {
        result.modalPerPorsiRp = ans.nilai;
      } else if (ans.status === 'TIDAK_TAHU') {
        result.tidakTahuModal = true;
      }
      continue;
    }

    if (ans.kode === 'BAHAN_UTAMA') {
      if (ans.status === 'DIJAWAB') {
        if (Array.isArray(ans.nilai)) {
          for (const id of ans.nilai) {
            if (bahanById.has(id)) {
              result.bahanIdsDipilih.push(id);
            } else if (id.trim()) {
              result.bahanNamaTambahan.push(id.trim());
            }
          }
        } else if (typeof ans.nilai === 'string' && ans.nilai.trim()) {
          const parts = ans.nilai
            .split(/[,;\n]+/)
            .map((s) => s.trim())
            .filter(Boolean);
          result.bahanNamaTambahan.push(...parts);
        }
      }
      continue;
    }

    if (ans.kode === 'HARGA_BAHAN_BELI') {
      if (ans.status === 'DIJAWAB' && typeof ans.nilai === 'number') {
        result.hargaBahanBeliRp = ans.nilai;
      }
      continue;
    }

    if (ans.kode === 'TARGET_MARGIN') {
      if (ans.status === 'DIJAWAB' && typeof ans.nilai === 'number') {
        result.targetMarginPct = ans.nilai;
      }
      continue;
    }

    if (ans.kode === 'CATATAN') {
      if (ans.status === 'DIJAWAB' && typeof ans.nilai === 'string' && ans.nilai.trim()) {
        result.catatanTambahan = ans.nilai.trim();
        // Parse explicit selling price constraint if owner mentions e.g. "harga jual Rp15.000"
        const priceMatch = /harga\s+jual\s*(?:rp\.?\s*)?(\d+(?:[.,]\d{3})+|\d{4,6})/i.exec(
          ans.nilai,
        );
        if (priceMatch) {
          const parsed = Number(priceMatch[1].replace(/[.,]/g, ''));
          if (Number.isFinite(parsed) && parsed >= 1000) {
            result.hargaJualTargetRp = parsed;
          }
        }
      }
    }
  }

  return result;
}
