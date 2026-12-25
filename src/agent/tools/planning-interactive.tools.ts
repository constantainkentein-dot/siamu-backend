import { createTool } from '@mastra/core/tools';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type {
  DrafJawabanItem,
  Pertanyaan,
  SesiPertanyaan,
} from '../../contracts/kontrak-evaluasi.js';
import { StatusBatchStok } from '../../generated/prisma/enums.js';
import { PengaturanService } from '../../pengaturan/pengaturan.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { StokService } from '../../stok/stok.service.js';
import { getOptionalAgentRuntime } from '../agent.context.js';
import type { RecipeCreativeService } from '../creative/recipe-creative.service.js';
import {
  calculatePlanningHpp,
  type PlanningBahanCostInput,
  type PlanningHppResult,
} from '../planning/planning-hpp.calculator.js';
import {
  buildValidatedPlanningQuestions,
  PLANNING_QUESTION_CODES,
  type PlanningCatalogContext,
  type PlanningKodePertanyaan,
} from '../planning/planning-katalog.js';
import type { RunEventService } from '../run-event.service.js';

export interface PlanningInteractiveToolsDeps {
  prisma: PrismaService;
  pengaturan: PengaturanService;
  stokService: StokService;
  runEventService?: RunEventService;
  recipeCreativeService?: RecipeCreativeService;
}

export function formatPlanningSession(sesi: {
  id: string;
  runId?: string | null;
  ronde: number;
  maksRonde: number;
  versi: number;
  status: string;
  pertanyaanJson: unknown;
  drafJson?: unknown;
  dibuatPada: Date;
  kedaluwarsaPada: Date;
}): SesiPertanyaan {
  const pertanyaan = Array.isArray(sesi.pertanyaanJson)
    ? (sesi.pertanyaanJson as Pertanyaan[])
    : [];
  const draf =
    sesi.drafJson && typeof sesi.drafJson === 'object' && !Array.isArray(sesi.drafJson)
      ? (sesi.drafJson as Record<string, DrafJawabanItem>)
      : {};

  return {
    id: sesi.id,
    evaluasiId: sesi.runId ?? sesi.id,
    runId: sesi.runId ?? sesi.id,
    ronde: sesi.ronde,
    maksRonde: sesi.maksRonde,
    versi: sesi.versi,
    status: sesi.status as SesiPertanyaan['status'],
    pertanyaan,
    draf,
    dibuatPada: sesi.dibuatPada.toISOString(),
    kedaluwarsaPada: sesi.kedaluwarsaPada.toISOString(),
    waktuServer: new Date().toISOString(),
  };
}

export async function loadPlanningCatalogContext(
  prisma: PrismaService,
  pengaturan: PengaturanService,
  params: {
    warungId?: string | null;
    tujuan: string;
    targetPorsi?: number;
    catatan?: string;
  },
): Promise<PlanningCatalogContext> {
  const [targetMarginPct, ambangHari] = await Promise.all([
    pengaturan.get('target_margin_pct').catch(() => 35),
    pengaturan.get('ambang_kedaluwarsa_hari').catch(() => 3),
  ]);

  const warung = params.warungId
    ? await prisma.warung?.findUnique({ where: { id: params.warungId } }).catch(() => null)
    : await prisma.warung?.findFirst({ where: { aktif: true } }).catch(() => null);

  const rawMenus =
    (await prisma.menu
      ?.findMany({
        where: {
          aktif: true,
          ...(params.warungId ? { warungId: params.warungId } : {}),
        },
        include: {
          snapshotHpps: {
            orderBy: { computedAt: 'desc' },
            take: 1,
          },
        },
        orderBy: { nama: 'asc' },
        take: 12,
      })
      .catch(() => [])) ?? [];

  const menus = rawMenus.map((m) => ({
    id: m.id,
    nama: m.nama,
    hargaJual: Number(m.hargaJual),
    estimasiHpp:
      m.snapshotHpps?.[0]?.hpp != null ? Number(m.snapshotHpps[0].hpp) : null,
  }));

  const rawBahan =
    (await prisma.bahan
      ?.findMany({
        where: params.warungId ? { warungId: params.warungId } : undefined,
        include: {
          batches: {
            where: {
              status: StatusBatchStok.aktif,
              qtySisa: { gt: 0 },
            },
            orderBy: { tglKedaluwarsa: 'asc' },
          },
        },
        take: 30,
      })
      .catch(() => [])) ?? [];

  const expiryCutoff = Date.now() + ambangHari * 24 * 60 * 60 * 1000;
  const bahanStok = rawBahan
    .map((b) => {
      const batches = b.batches ?? [];
      let totalQty = 0;
      let weightedCost = 0;
      let nearExpiry = false;
      for (const batch of batches) {
        const qty = Number(batch.qtySisa);
        const price = Number(batch.hargaPerSatuanDasar);
        totalQty += qty;
        if (qty > 0 && price > 0) {
          weightedCost += qty * price;
        }
        if (
          batch.tglKedaluwarsa &&
          batch.tglKedaluwarsa.getTime() <= expiryCutoff
        ) {
          nearExpiry = true;
        }
      }
      return {
        id: b.id,
        nama: b.nama,
        satuanDasar: b.satuanDasar,
        stokTersedia: totalQty,
        hargaRataRp: totalQty > 0 && weightedCost > 0 ? weightedCost / totalQty : null,
        hampirKedaluwarsa: nearExpiry,
      };
    })
    .filter((b) => b.stokTersedia > 0);

  return {
    menus,
    bahanStok,
    langkahPorsi: warung?.langkahPorsi ?? 1,
    targetMarginPct,
    tujuan: params.tujuan,
    ...(params.targetPorsi ? { targetPorsiSudahAda: params.targetPorsi } : {}),
    ...(params.catatan ? { catatanSudahAda: params.catatan } : {}),
  };
}

export async function persistPlanningQuestionSession(params: {
  prisma: PrismaService;
  runEventService?: RunEventService;
  runId: string;
  ronde: number;
  pertanyaan: Pertanyaan[];
}): Promise<SesiPertanyaan> {
  const now = new Date();
  const expires = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const id = randomUUID();

  const saved = params.prisma.sesiPertanyaan?.create
    ? await params.prisma.sesiPertanyaan.create({
        data: {
          id,
          evaluasiId: null,
          runId: params.runId,
          ronde: params.ronde,
          maksRonde: 2,
          versi: 1,
          status: 'DIAJUKAN',
          pertanyaanJson: params.pertanyaan as unknown as object,
          drafJson: {},
          kedaluwarsaPada: expires,
        },
      })
    : {
        id,
        runId: params.runId,
        ronde: params.ronde,
        maksRonde: 2,
        versi: 1,
        status: 'DIAJUKAN',
        pertanyaanJson: params.pertanyaan,
        drafJson: {},
        dibuatPada: now,
        kedaluwarsaPada: expires,
      };

  const formatted = formatPlanningSession(saved);

  if (params.runEventService) {
    try {
      await params.runEventService.emit(params.runId, 'pertanyaan.diajukan', {
        sesiId: formatted.id,
        ronde: formatted.ronde,
        maksRonde: formatted.maksRonde,
        jumlah: formatted.pertanyaan.length,
      });
    } catch {
      // Non-fatal in unit/offline test environments without run_event table
    }
  }

  return formatted;
}

export function createPlanningInteractiveTools(
  deps: PlanningInteractiveToolsDeps,
) {
  const tanyaPemilikRencanaTool = createTool({
    id: 'tanya_pemilik_rencana',
    description:
      'Ajukan pertanyaan terstruktur ke pemilik warung (menu makanan, target porsi, perkiraan modal per 1 porsi, bahan utama, target margin) sebelum menghitung HPP akhir. Memanggil tool ini menjeda run hingga pemilik menjawab.',
    inputSchema: z.object({
      ringkasanKebutuhan: z
        .string()
        .trim()
        .max(240)
        .optional(),
      pertanyaan: z
        .array(
          z.object({
            kode: z.enum(
              PLANNING_QUESTION_CODES as unknown as [
                PlanningKodePertanyaan,
                ...PlanningKodePertanyaan[],
              ],
            ),
            teks: z.string().trim().min(5).max(140),
            alasan: z.string().trim().min(5).max(200),
            wajib: z.boolean().default(true),
          }),
        )
        .min(1)
        .max(5),
    }),
    execute: async (input, context) => {
      const runtime = getOptionalAgentRuntime(context?.requestContext);
      if (!runtime) {
        return {
          paused: false,
          error: 'NO_RUNTIME',
          message: 'Konteks runtime agen tidak tersedia untuk sesi pertanyaan.',
        };
      }

      const ctx = await loadPlanningCatalogContext(deps.prisma, deps.pengaturan, {
        warungId: runtime.warungId ?? null,
        tujuan:
          runtime.tujuan ??
          input.ringkasanKebutuhan ??
          'Klarifikasi rencana menu warung',
        targetPorsi: runtime.targetPorsi,
      });

      const pertanyaan = buildValidatedPlanningQuestions(input.pertanyaan, ctx);
      const formattedSesi = await persistPlanningQuestionSession({
        prisma: deps.prisma,
        runEventService: deps.runEventService,
        runId: runtime.runId,
        ronde: runtime.ronde,
        pertanyaan,
      });

      runtime.pausedForQuestions = true;
      runtime.pendingQuestionSession = formattedSesi;
      runtime.abortController.abort('PAUSED_FOR_QUESTIONS');

      return {
        paused: true,
        sesiId: formattedSesi.id,
        jumlahPertanyaan: pertanyaan.length,
        kodePertanyaan: pertanyaan.map((p) => p.kode),
        pesan:
          'Pertanyaan klarifikasi telah dikirim ke pemilik warung. Eksekusi dijeda hingga pemilik menjawab.',
      };
    },
  });

  const hitungHppPerencanaanTool = createTool({
    id: 'hitung_hpp_perencanaan',
    description:
      'Menghitung HPP perencanaan, total modal produksi, saran harga jual, dan margin secara deterministik dari stok DB dan/atau modal perkiraan 1 porsi dari pemilik. Menolak membuat margin palsu jika data biaya belum lengkap.',
    inputSchema: z.object({
      namaMenu: z.string().trim().min(1).max(120),
      menuId: z.string().uuid().optional(),
      targetPorsi: z.number().int().min(1).max(500),
      modalPerPorsiPemilikRp: z.number().positive().max(500_000).optional(),
      bahanDipilih: z
        .array(
          z.object({
            bahanId: z.string().uuid().optional(),
            namaBahan: z.string().trim().min(1).max(100),
            qtyPerPorsi: z.number().positive().optional(),
            satuan: z.string().trim().max(20).optional(),
            hargaPerSatuanRp: z.number().positive().optional(),
            biayaPerPorsiRp: z.number().positive().optional(),
          }),
        )
        .default([]),
      targetMarginPct: z.number().min(5).max(95).optional(),
      hargaJualTargetRp: z.number().positive().optional(),
    }),
    execute: async (input, context): Promise<PlanningHppResult> => {
      const runtime = getOptionalAgentRuntime(context?.requestContext);
      const [defaultMarginPct, pembulatanRp] = await Promise.all([
        deps.pengaturan.get('target_margin_pct').catch(() => 35),
        deps.pengaturan.get('step_harga_rp').catch(() => 500),
      ]);

      const enrichedBahan = await enrichPlanningIngredients({
        prisma: deps.prisma,
        menuId: input.menuId,
        bahanDipilih: input.bahanDipilih,
      });

      const result = calculatePlanningHpp({
        namaMenu: input.namaMenu,
        menuId: input.menuId ?? null,
        targetPorsi: input.targetPorsi,
        modalPerPorsiPemilikRp: input.modalPerPorsiPemilikRp ?? null,
        bahan: enrichedBahan,
        targetMarginPct: input.targetMarginPct ?? defaultMarginPct,
        hargaJualTargetRp: input.hargaJualTargetRp ?? null,
        pembulatanRp,
      });

      if (runtime) {
        runtime.planningHppResult = result;
      }

      return result;
    },
  });

  const buatDrafResepTool = createTool({
    id: 'buat_draf_resep',
    description:
      'Membuat draf resep baru lengkap beserta komposisi bahan dari stok warung, langkah memasak, dan referensi foto makanan.',
    inputSchema: z.object({
      tema: z.string().trim().min(2).max(160),
      jumlahPorsiResep: z.number().int().min(1).max(100).default(10),
      targetMarginPct: z.number().min(5).max(95).optional(),
      prioritasFefo: z.boolean().default(true),
      gunakanRisetWeb: z.boolean().default(false),
    }),
    execute: async (input, context) => {
      if (!deps.recipeCreativeService) {
        return {
          error: 'SERVICE_UNAVAILABLE',
          message: 'Layanan pembuat draf resep belum diaktifkan.',
        };
      }
      const runtime = getOptionalAgentRuntime(context?.requestContext);
      const actor = {
        id: runtime?.penggunaId ?? 'system',
        warungId: runtime?.warungId ?? null,
        peran: runtime?.peran ?? 'pemilik',
        nama: 'Pemilik',
        email: 'pemilik@warung.id',
        kontak: null,
        aktif: true,
      } as const;

      const generated = await deps.recipeCreativeService.generateRecipeDraft(
        {
          tema: input.tema,
          jumlahPorsiResep: input.jumlahPorsiResep,
          targetMarginPct: input.targetMarginPct,
          prioritasFefo: input.prioritasFefo,
          gunakanRisetWeb: input.gunakanRisetWeb,
          modeDemo: runtime?.modeDemo ?? false,
        },
        actor as any,
      );

      if (runtime) {
        runtime.generatedRecipeDraft = generated;
        const seen = new Set(runtime.referencePhotos.map((p) => p.imageUrl));
        for (const photo of generated.fotoReferensi ?? []) {
          if (runtime.referencePhotos.length >= 6) break;
          if (!seen.has(photo.imageUrl)) {
            seen.add(photo.imageUrl);
            runtime.referencePhotos.push(photo);
          }
        }
      }

      return {
        namaMenu: generated.draft.namaMenu,
        kategori: generated.draft.kategori,
        jumlahPorsiResep: generated.draft.jumlahPorsiResep,
        estimasiHppPerPorsiRp: generated.draft.estimasiHppPerPorsiRp,
        saranHargaJualRp: generated.draft.saranHargaJualRp,
        costIncomplete: generated.draft.costIncomplete,
        bahanResep: generated.draft.bahanResep,
        bumbuTambahan: generated.draft.bumbuTambahan,
        langkahMasak: generated.draft.langkahMasak,
        fotoReferensi: generated.fotoReferensi,
      };
    },
  });

  return {
    tanya_pemilik_rencana: tanyaPemilikRencanaTool,
    hitung_hpp_perencanaan: hitungHppPerencanaanTool,
    buat_draf_resep: buatDrafResepTool,
  };
}

export async function enrichPlanningIngredients(params: {
  prisma: PrismaService;
  menuId?: string | null;
  bahanDipilih: Array<{
    bahanId?: string;
    namaBahan: string;
    qtyPerPorsi?: number;
    satuan?: string;
    hargaPerSatuanRp?: number;
    biayaPerPorsiRp?: number;
  }>;
}): Promise<PlanningBahanCostInput[]> {
  const out: PlanningBahanCostInput[] = [];
  const coveredBahanIds = new Set<string>();

  if (params.menuId && params.prisma.resepItem?.findMany) {
    const recipeItems = await params.prisma.resepItem
      .findMany({
        where: { menuId: params.menuId },
        include: {
          bahan: {
            include: {
              batches: {
                where: { status: StatusBatchStok.aktif, qtySisa: { gt: 0 } },
                orderBy: { tglKedaluwarsa: 'asc' },
              },
            },
          },
        },
      })
      .catch(() => []);

    for (const ri of recipeItems) {
      coveredBahanIds.add(ri.bahanId);
      const batches = ri.bahan?.batches ?? [];
      let totalQty = 0;
      let weightedCost = 0;
      for (const b of batches) {
        const q = Number(b.qtySisa);
        const p = Number(b.hargaPerSatuanDasar);
        totalQty += q;
        if (q > 0 && p > 0) weightedCost += q * p;
      }
      const avgPrice = totalQty > 0 && weightedCost > 0 ? weightedCost / totalQty : null;
      const qtyPerPorsi = Number(ri.qty) * (1 + Number(ri.susutPct ?? 0) / 100);
      out.push({
        bahanId: ri.bahanId,
        namaBahan: ri.bahan?.nama ?? 'Bahan',
        qtyPerPorsi,
        satuan: ri.satuanDasar,
        hargaPerSatuanRp: avgPrice,
        stokTersedia: totalQty,
        dariStokDb: true,
      });
    }
  }

  for (const item of params.bahanDipilih) {
    if (item.bahanId && coveredBahanIds.has(item.bahanId)) {
      continue;
    }

    let bahanDb:
      | {
          id: string;
          nama: string;
          satuanDasar: string;
          batches: Array<{ qtySisa: unknown; hargaPerSatuanDasar: unknown }>;
        }
      | null = null;

    if (item.bahanId && params.prisma.bahan?.findUnique) {
      bahanDb = await params.prisma.bahan
        .findUnique({
          where: { id: item.bahanId },
          include: {
            batches: {
              where: { status: StatusBatchStok.aktif, qtySisa: { gt: 0 } },
            },
          },
        })
        .catch(() => null);
    }

    if (bahanDb) {
      let totalQty = 0;
      let weightedCost = 0;
      for (const b of bahanDb.batches ?? []) {
        const q = Number(b.qtySisa);
        const p = Number(b.hargaPerSatuanDasar);
        totalQty += q;
        if (q > 0 && p > 0) weightedCost += q * p;
      }
      const dbUnitPrice =
        totalQty > 0 && weightedCost > 0 ? weightedCost / totalQty : null;

      out.push({
        bahanId: bahanDb.id,
        namaBahan: item.namaBahan || bahanDb.nama,
        qtyPerPorsi: item.qtyPerPorsi,
        satuan: item.satuan ?? bahanDb.satuanDasar,
        hargaPerSatuanRp: item.hargaPerSatuanRp ?? dbUnitPrice,
        biayaPerPorsiRp: item.biayaPerPorsiRp,
        stokTersedia: totalQty,
        dariStokDb: true,
      });
    } else {
      out.push({
        namaBahan: item.namaBahan,
        qtyPerPorsi: item.qtyPerPorsi,
        satuan: item.satuan,
        hargaPerSatuanRp: item.hargaPerSatuanRp ?? null,
        biayaPerPorsiRp: item.biayaPerPorsiRp ?? null,
        stokTersedia: null,
        dariStokDb: false,
      });
    }
  }

  return out;
}
