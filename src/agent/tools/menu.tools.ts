import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import {
  addDays,
  getJakartaDateString,
  parseDateOnly,
} from '../../common/utils/date.util.js';
import {
  roundHalfUp,
  roundHalfUpDecimals,
} from '../../common/utils/math.util.js';
import {
  KanalKonten,
  StatusMenuHarian,
  TipeMutasiStok,
} from '../../generated/prisma/enums.js';
import { KontenService } from '../../konten/konten.service.js';
import { MenuHarianService } from '../../menu-harian/menu-harian.service.js';
import { PengaturanService } from '../../pengaturan/pengaturan.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { getAgentRuntime, getOptionalAgentRuntime } from '../agent.context.js';
import { MenuValidator } from '../validators/menu.validator.js';

export interface MenuToolsDeps {
  prisma: PrismaService;
  pengaturan: PengaturanService;
  menuHarianService: MenuHarianService;
  kontenService: KontenService;
  menuValidator: MenuValidator;
}

export function createMenuTools(deps: MenuToolsDeps) {
  const cekKelayakanMenuTool = createTool({
    id: 'cek_kelayakan_menu',
    description:
      'Memeriksa kelayakan porsi untuk satu menu dengan simulasi FEFO (kekurangan bahan, bahan hampir kedaluwarsa terpakai, nilai terselamatkan Rp). Jika menuId dikosongkan, mengembalikan rekomendasi menu berbasis FEFO & skor.',
    inputSchema: z.object({
      menuId: z.string().uuid().optional(),
      porsi: z.number().int().positive().optional(),
      tanggal: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    }),
    execute: async (input, context) => {
      const runtime = getOptionalAgentRuntime(context?.requestContext);
      const tanggal = input.tanggal ?? runtime?.tanggal ?? getJakartaDateString();

      if (!input.menuId) {
        return deps.menuHarianService.suggestMenu({ tanggal });
      }

      const targetPorsi = input.porsi ?? (await deps.pengaturan.get('min_porsi'));
      const validation = await deps.menuValidator.validateMenuPlan({
        tanggal,
        items: [{ menuId: input.menuId, targetPorsi }],
        allowShortageForRestock: false,
      });

      const summary = validation.itemSummaries[0];
      return {
        tanggal,
        menuId: input.menuId,
        namaMenu: summary?.namaMenu ?? null,
        porsiDiminta: targetPorsi,
        layak: validation.valid,
        kekuranganBahan: validation.shortfalls,
        batchHampirKedaluwarsaTerpakai: summary?.batchPenyelamat ?? [],
        nilaiTerselamatkanRp: validation.totalRescuedValueRp,
        hppPerPorsi: summary?.hppPerPorsi ?? null,
        marginPct: summary?.marginPct ?? null,
        diBawahTargetMargin: validation.belowTargetMenus.length > 0,
        peringatan: validation.warnings,
        galat: validation.errors,
      };
    },
  });

  const bacaRiwayatPenjualanTool = createTool({
    id: 'baca_riwayat_penjualan',
    description:
      'Membaca riwayat realisasi menu harian / pemakaian stok menu dalam periode hari terakhir sebagai konteks permintaan.',
    inputSchema: z.object({
      periodeHari: z.number().int().min(1).max(90).optional(),
    }),
    execute: async (input, context) => {
      const runtime = getOptionalAgentRuntime(context?.requestContext);
      const todayStr = runtime?.tanggal ?? getJakartaDateString();
      const periodeHari = input.periodeHari ?? 14;
      const startDate = parseDateOnly(addDays(todayStr, -periodeHari));

      const plans = await deps.prisma.menuHarian.findMany({
        where: {
          tanggal: { gte: startDate },
          status: {
            in: [
              StatusMenuHarian.disetujui,
              StatusMenuHarian.dipublikasi,
              StatusMenuHarian.draft,
            ],
          },
        },
        include: {
          items: { include: { menu: true } },
          mutasiStok: { where: { tipe: TipeMutasiStok.pakai } },
        },
        orderBy: { tanggal: 'desc' },
      });

      const agg = new Map<
        string,
        { menuId: string; namaMenu: string; totalTargetPorsi: number; hariMuncul: number }
      >();

      for (const p of plans) {
        for (const item of p.items) {
          const prev = agg.get(item.menuId);
          if (prev) {
            prev.totalTargetPorsi += item.targetPorsi;
            prev.hariMuncul += 1;
          } else {
            agg.set(item.menuId, {
              menuId: item.menuId,
              namaMenu: item.menu.nama,
              totalTargetPorsi: item.targetPorsi,
              hariMuncul: 1,
            });
          }
        }
      }

      return {
        periodeHari,
        tanggalMulai: addDays(todayStr, -periodeHari),
        tanggalAkhir: todayStr,
        ringkasanPerMenu: Array.from(agg.values()).map((r) => ({
          ...r,
          rataRataPorsiPerMuncul: roundHalfUpDecimals(
            r.totalTargetPorsi / Math.max(1, r.hariMuncul),
            1,
          ),
        })),
      };
    },
  });

  const simpanRencanaMenuTool = createTool({
    id: 'simpan_rencana_menu',
    description:
      'Memvalidasi rencana menu secara deterministik lalu menyimpannya sebagai DRAF (R1). Jika validator menolak, mengembalikan rincian pelanggaran agar agen dapat memperbaiki (maksimal 3 kali).',
    inputSchema: z.object({
      tanggal: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      alasanStrategi: z.string().max(500).optional(),
      allowShortageForRestock: z
        .boolean()
        .optional()
        .describe(
          'Set true hanya jika stok kurang untuk porsi target dan agen akan langsung melanjutkan ke hitung_kebutuhan_belanja & buat_draft_pesanan',
        ),
      items: z
        .array(
          z.object({
            menuId: z.string().uuid(),
            targetPorsi: z.number().int().positive(),
          }),
        )
        .min(1),
    }),
    execute: async (input, context) => {
      const runtime = getAgentRuntime(context?.requestContext);
      const tanggal = input.tanggal ?? runtime.tanggal;

      const validation = await deps.menuValidator.validateMenuPlan({
        tanggal,
        items: input.items,
        allowShortageForRestock: input.allowShortageForRestock ?? false,
      });

      if (!validation.valid) {
        return {
          saved: false,
          valid: false,
          tanggal,
          errors: validation.errors,
          shortfalls: validation.shortfalls,
          belowTargetMenus: validation.belowTargetMenus,
          message:
            'Rencana menu ditolak validator deterministik. Perbaiki porsi/menu sesuai stok atau gunakan allowShortageForRestock jika memang perlu restock supplier.',
        };
      }

      const tanggalDate = parseDateOnly(tanggal);
      const existingActive = await deps.prisma.menuHarian.findFirst({
        where: {
          tanggal: tanggalDate,
          status: { not: StatusMenuHarian.ditolak },
        },
      });

      let savedPlan;
      if (existingActive && existingActive.status === StatusMenuHarian.draft) {
        savedPlan = await deps.prisma.$transaction(async (tx) => {
          await tx.menuHarianItem.deleteMany({
            where: { menuHarianId: existingActive.id },
          });
          await tx.menuHarianItem.createMany({
            data: validation.itemSummaries.map((s) => ({
              menuHarianId: existingActive.id,
              menuId: s.menuId,
              targetPorsi: s.targetPorsi,
              alasan: `Rescued Rp ${s.rescuedValueRp.toLocaleString('id-ID')}, Margin ${s.marginPct}%`,
              batchPenyelamat: s.batchPenyelamat,
            })),
          });
          return tx.menuHarian.update({
            where: { id: existingActive.id },
            data: {
              alasanStrategi:
                input.alasanStrategi ?? existingActive.alasanStrategi,
              estimasiLimbahDihindariRp: validation.totalRescuedValueRp,
              version: { increment: 1 },
            },
            include: { items: { include: { menu: true } } },
          });
        });
      } else {
        savedPlan = await deps.prisma.menuHarian.create({
          data: {
            tanggal: tanggalDate,
            status: StatusMenuHarian.draft,
            alasanStrategi:
              input.alasanStrategi ??
              'Prioritas bahan hampir kedaluwarsa (FEFO)',
            estimasiLimbahDihindariRp: validation.totalRescuedValueRp,
            items: {
              create: validation.itemSummaries.map((s) => ({
                menuId: s.menuId,
                targetPorsi: s.targetPorsi,
                alasan: `Rescued Rp ${s.rescuedValueRp.toLocaleString('id-ID')}, Margin ${s.marginPct}%`,
                batchPenyelamat: s.batchPenyelamat,
              })),
            },
          },
          include: { items: { include: { menu: true } } },
        });
      }

      if (!runtime.createdMenuHarianIds.includes(savedPlan.id)) {
        runtime.createdMenuHarianIds.push(savedPlan.id);
      }

      return {
        saved: true,
        valid: true,
        menuHarianId: savedPlan.id,
        status: savedPlan.status,
        tanggal,
        estimasiLimbahDihindariRp: validation.totalRescuedValueRp,
        shortfalls: validation.shortfalls,
        belowTargetMenus: validation.belowTargetMenus,
        items: validation.itemSummaries,
      };
    },
  });

  const buatTeksMenuTool = createTool({
    id: 'buat_teks_menu',
    description:
      'Membuat draf teks promosi menu untuk WhatsApp atau Story. Nama menu dan harga jual diisi otomatis secara deterministik dari basis data agar harga tidak pernah salah.',
    inputSchema: z.object({
      menuHarianId: z.string().uuid(),
      kanal: z.enum(['wa', 'story']),
      gaya: z.enum(['santai', 'formal']).optional(),
      kalimatPembuka: z.string().max(120).optional(),
      kalimatPenutup: z.string().max(120).optional(),
    }),
    execute: async (input, context) => {
      const runtime = getAgentRuntime(context?.requestContext);
      const mh = await deps.prisma.menuHarian.findUnique({
        where: { id: input.menuHarianId },
        include: { items: { include: { menu: true } } },
      });
      if (!mh) {
        return {
          created: false,
          error: 'Menu harian tidak ditemukan',
        };
      }

      const gaya = input.gaya ?? 'santai';
      const menuLines = mh.items.map((item) => {
        const harga = roundHalfUp(Number(item.menu.hargaJual));
        return `- ${item.menu.nama} (${item.targetPorsi} porsi): Rp ${harga.toLocaleString('id-ID')}`;
      });

      const pembuka =
        input.kalimatPembuka ??
        (gaya === 'formal'
          ? 'Menu Warung Hari Ini:'
          : 'Halo! Menu spesial warung hari ini sudah siap:');
      const penutup =
        input.kalimatPenutup ??
        (gaya === 'formal'
          ? 'Silakan pesan sebelum kehabisan.'
          : 'Yuk pesan sekarang sebelum kehabisan!');

      let teks =
        input.kanal === 'story'
          ? `${pembuka}\n${mh.items
              .map(
                (i) =>
                  `${i.menu.nama} Rp ${roundHalfUp(Number(i.menu.hargaJual)).toLocaleString('id-ID')}`,
              )
              .join(' | ')}\n${penutup}`
          : `${pembuka}\n${menuLines.join('\n')}\n${penutup}`;

      if (input.kanal === 'story' && teks.length > 300) {
        teks = mh.items
          .map(
            (i) =>
              `${i.menu.nama} Rp ${roundHalfUp(Number(i.menu.hargaJual)).toLocaleString('id-ID')}`,
          )
          .join('\n')
          .slice(0, 300);
      }

      const created = await deps.kontenService.create({
        menuHarianId: mh.id,
        kanal: input.kanal as KanalKonten,
        gaya,
        teks,
      });

      if (!runtime.createdKontenIds.includes(created.id)) {
        runtime.createdKontenIds.push(created.id);
      }

      const validationErrors = created.validationErrors as string[] | null;

      return {
        created: true,
        teksId: created.id,
        menuHarianId: mh.id,
        kanal: created.kanal,
        gaya: created.gaya,
        status: created.status,
        teks: created.teks,
        lolosValidasi: !validationErrors || validationErrors.length === 0,
        validationErrors: validationErrors ?? [],
      };
    },
  });

  return {
    cek_kelayakan_menu: cekKelayakanMenuTool,
    baca_riwayat_penjualan: bacaRiwayatPenjualanTool,
    simpan_rencana_menu: simpanRencanaMenuTool,
    buat_teks_menu: buatTeksMenuTool,
  };
}
