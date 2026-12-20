import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { DomainException } from '../common/exceptions/domain.exception.js';
import {
  addDays,
  formatDateOnly,
  getJakartaDateString,
  parseDateOnly,
} from '../common/utils/date.util.js';
import {
  hashCanonical,
  roundHalfUp,
  roundHalfUpDecimals,
} from '../common/utils/math.util.js';
import {
  Prisma,
  StatusBatchStok,
  StatusMenuHarian,
} from '../generated/prisma/client.js';
import { PengaturanService } from '../pengaturan/pengaturan.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StokService } from '../stok/stok.service.js';

export const saranMenuSchema = z.object({
  tanggal: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  jumlahItem: z.number().int().positive().max(20).optional(),
  ambangHari: z.number().int().min(0).max(30).optional(),
});

export const createMenuHarianSchema = z.object({
  tanggal: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  alasanStrategi: z.string().trim().optional(),
  items: z
    .array(
      z.object({
        menuId: z.string().uuid(),
        targetPorsi: z.number().int().positive(),
      }),
    )
    .optional(),
});

export const patchMenuHarianItemSchema = z.object({
  items: z
    .array(
      z.object({
        menuId: z.string().uuid(),
        targetPorsi: z.number().int().positive(),
      }),
    )
    .min(1),
});

export const realisasiMenuHarianSchema = z.object({
  items: z
    .array(
      z.object({
        menuId: z.string().uuid(),
        porsiTerjual: z.number().int().positive(),
      }),
    )
    .min(1),
  allowPartial: z.boolean().optional(),
});

interface SimBatch {
  id: string;
  bahanId: string;
  qtySisa: number;
  hargaPerSatuanDasar: number;
  isExpiring: boolean;
}

export interface SuggestedMenuCandidate {
  menuId: string;
  namaMenu: string;
  targetPorsi: number;
  skor: number;
  rescuedValueRp: number;
  marginPct: number;
  coverage: number;
  alasan: string;
  batchPenyelamat: Array<{ batchId: string; nilaiRp: number; qtyUsed: number }>;
}

@Injectable()
export class MenuHarianService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pengaturan: PengaturanService,
    private readonly stokService: StokService,
  ) {}

  async suggestMenu(dto: z.infer<typeof saranMenuSchema>) {
    const tanggalStr = dto.tanggal ?? getJakartaDateString();
    const serviceDate = parseDateOnly(tanggalStr);

    const ambangHari =
      dto.ambangHari ?? (await this.pengaturan.get('ambang_kedaluwarsa_hari'));
    const jumlahItem =
      dto.jumlahItem ?? (await this.pengaturan.get('jumlah_menu_harian'));
    const minPorsi = await this.pengaturan.get('min_porsi');
    const maxPorsiPerMenu = await this.pengaturan.get('max_porsi_per_menu');
    const bobot = await this.pengaturan.get('bobot_skor');

    const expiryLimitDate = parseDateOnly(addDays(tanggalStr, ambangHari));

    const activeBatches = await this.prisma.batchStok.findMany({
      where: {
        status: StatusBatchStok.aktif,
        qtySisa: { gt: 0 },
        OR: [
          { tglKedaluwarsa: null },
          { tglKedaluwarsa: { gte: serviceDate } },
        ],
      },
      orderBy: [{ tglKedaluwarsa: 'asc' }, { tglMasuk: 'asc' }, { id: 'asc' }],
    });

    const simBatches: SimBatch[] = activeBatches.map((b) => ({
      id: b.id,
      bahanId: b.bahanId,
      qtySisa: Number(b.qtySisa),
      hargaPerSatuanDasar: Number(b.hargaPerSatuanDasar),
      isExpiring:
        b.tglKedaluwarsa !== null &&
        b.tglKedaluwarsa.getTime() <= expiryLimitDate.getTime(),
    }));

    const menus = await this.prisma.menu.findMany({
      where: { aktif: true },
      include: { resepItems: { include: { bahan: true } } },
      orderBy: { id: 'asc' },
    });

    const selected: SuggestedMenuCandidate[] = [];
    const remainingMenuIds = new Set(menus.map((m) => m.id));

    for (let step = 0; step < jumlahItem; step++) {
      const candidates: Array<{
        menu: (typeof menus)[number];
        targetPorsi: number;
        rescuedValueRp: number;
        marginPct: number;
        coverage: number;
        batchPenyelamat: Array<{
          batchId: string;
          nilaiRp: number;
          qtyUsed: number;
        }>;
        consumedPerBatch: Map<string, number>;
      }> = [];

      for (const menu of menus) {
        if (!remainingMenuIds.has(menu.id) || menu.resepItems.length === 0) {
          continue;
        }

        // Check if recipe uses at least one expiring bahan with remaining qty > 0
        const hasExpiringBahan = menu.resepItems.some((ri) =>
          simBatches.some(
            (b) => b.bahanId === ri.bahanId && b.isExpiring && b.qtySisa > 0,
          ),
        );
        if (!hasExpiringBahan) continue;

        // Compute max portions supported by available stock & expiring stock
        let maxSupportedPortions = maxPorsiPerMenu;
        let portionsToUseExpiring = 0;
        let availableItemsCount = 0;

        for (const ri of menu.resepItems) {
          const perPorsi =
            (Number(ri.qty) * (1 + Number(ri.susutPct) / 100)) /
            menu.jumlahPorsiResep;
          if (perPorsi <= 0) continue;

          const totalAvail = simBatches
            .filter((b) => b.bahanId === ri.bahanId && b.qtySisa > 0)
            .reduce((s, b) => s + b.qtySisa, 0);
          const supported = Math.floor(totalAvail / perPorsi);
          maxSupportedPortions = Math.min(maxSupportedPortions, supported);

          if (supported >= minPorsi) {
            availableItemsCount++;
          }

          const expiringAvail = simBatches
            .filter(
              (b) => b.bahanId === ri.bahanId && b.isExpiring && b.qtySisa > 0,
            )
            .reduce((s, b) => s + b.qtySisa, 0);
          if (expiringAvail > 0) {
            portionsToUseExpiring = Math.max(
              portionsToUseExpiring,
              Math.ceil(expiringAvail / perPorsi),
            );
          }
        }

        if (maxSupportedPortions < minPorsi) continue;

        const targetPorsi = Math.max(
          minPorsi,
          Math.min(
            portionsToUseExpiring || maxPorsiPerMenu,
            maxPorsiPerMenu,
            maxSupportedPortions,
          ),
        );

        // Simulate FEFO consumption for targetPorsi
        let rescuedValue = 0;
        let totalCost = 0;
        const batchPenyelamat: Array<{
          batchId: string;
          nilaiRp: number;
          qtyUsed: number;
        }> = [];
        const consumedPerBatch = new Map<string, number>();

        for (const ri of menu.resepItems) {
          const needed =
            (targetPorsi * Number(ri.qty) * (1 + Number(ri.susutPct) / 100)) /
            menu.jumlahPorsiResep;
          let rem = needed;
          for (const b of simBatches) {
            if (b.bahanId !== ri.bahanId || b.qtySisa <= 0 || rem <= 0) {
              continue;
            }
            const take = Math.min(b.qtySisa, rem);
            const val = take * b.hargaPerSatuanDasar;
            totalCost += val;
            consumedPerBatch.set(
              b.id,
              (consumedPerBatch.get(b.id) ?? 0) + take,
            );
            if (b.isExpiring) {
              rescuedValue += val;
              batchPenyelamat.push({
                batchId: b.id,
                nilaiRp: roundHalfUp(val),
                qtyUsed: roundHalfUpDecimals(take, 3),
              });
            }
            rem -= take;
          }
        }

        if (rescuedValue <= 0) continue;

        const hppPerPorsi = totalCost / targetPorsi;
        const hargaJual = Number(menu.hargaJual);
        const marginPct =
          hargaJual > 0 ? ((hargaJual - hppPerPorsi) / hargaJual) * 100 : 0;
        const coverage = availableItemsCount / menu.resepItems.length;

        candidates.push({
          menu,
          targetPorsi,
          rescuedValueRp: rescuedValue,
          marginPct: Math.max(0, marginPct),
          coverage,
          batchPenyelamat,
          consumedPerBatch,
        });
      }

      if (candidates.length === 0) break;

      const maxR = Math.max(...candidates.map((c) => c.rescuedValueRp), 1);
      const maxG = Math.max(...candidates.map((c) => c.marginPct), 1);

      const scored = candidates
        .map((c) => {
          const rNorm = c.rescuedValueRp / maxR;
          const gNorm = c.marginPct / maxG;
          const cNorm = c.coverage;
          const skor =
            bobot.r * rNorm + bobot.g * gNorm + bobot.c * cNorm;
          return { ...c, skor: roundHalfUpDecimals(skor, 4) };
        })
        .sort((a, b) => {
          if (b.skor !== a.skor) return b.skor - a.skor;
          return a.menu.id.localeCompare(b.menu.id);
        });

      const winner = scored[0];
      if (!winner) break;

      // Reserve winner stock in simulation
      for (const b of simBatches) {
        const used = winner.consumedPerBatch.get(b.id) ?? 0;
        if (used > 0) {
          b.qtySisa = Math.max(0, b.qtySisa - used);
        }
      }
      remainingMenuIds.delete(winner.menu.id);

      selected.push({
        menuId: winner.menu.id,
        namaMenu: winner.menu.nama,
        targetPorsi: winner.targetPorsi,
        skor: winner.skor,
        rescuedValueRp: roundHalfUp(winner.rescuedValueRp),
        marginPct: roundHalfUpDecimals(winner.marginPct, 1),
        coverage: roundHalfUpDecimals(winner.coverage, 2),
        alasan: `Menyelamatkan bahan senilai Rp ${roundHalfUp(winner.rescuedValueRp).toLocaleString('id-ID')}`,
        batchPenyelamat: winner.batchPenyelamat,
      });
    }

    const estimasiLimbahDihindariRp = selected.reduce(
      (sum, s) => sum + s.rescuedValueRp,
      0,
    );

    return {
      calcId: hashCanonical({ tanggalStr, selected }).slice(0, 16),
      tanggal: tanggalStr,
      estimasiLimbahDihindariRp,
      candidates: selected,
    };
  }

  async createMenuHarian(dto: z.infer<typeof createMenuHarianSchema>) {
    const tanggalStr = dto.tanggal ?? getJakartaDateString();
    const tanggalDate = parseDateOnly(tanggalStr);

    const existing = await this.prisma.menuHarian.findFirst({
      where: {
        tanggal: tanggalDate,
        status: { not: StatusMenuHarian.ditolak },
      },
      select: { id: true },
    });

    if (existing) {
      throw new DomainException(
        'MENU_DATE_EXISTS',
        `Menu harian aktif untuk tanggal ${tanggalStr} sudah ada`,
      );
    }

    let itemsToSave: Array<{
      menuId: string;
      targetPorsi: number;
      skor: number | null;
      alasan: string | null;
      batchPenyelamat: Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput;
    }> = [];
    let estimasiLimbah = 0;

    if (dto.items && dto.items.length > 0) {
      itemsToSave = dto.items.map((i) => ({
        menuId: i.menuId,
        targetPorsi: i.targetPorsi,
        skor: null,
        alasan: 'Ditentukan manual',
        batchPenyelamat: Prisma.JsonNull,
      }));
    } else {
      const suggestion = await this.suggestMenu({ tanggal: tanggalStr });
      estimasiLimbah = suggestion.estimasiLimbahDihindariRp;
      itemsToSave = suggestion.candidates.map((c) => ({
        menuId: c.menuId,
        targetPorsi: c.targetPorsi,
        skor: c.skor,
        alasan: c.alasan,
        batchPenyelamat: c.batchPenyelamat as unknown as Prisma.InputJsonValue,
      }));
    }

    return this.prisma.menuHarian.create({
      data: {
        tanggal: tanggalDate,
        status: StatusMenuHarian.draft,
        alasanStrategi:
          dto.alasanStrategi ?? 'Prioritas bahan hampir kedaluwarsa (FEFO)',
        estimasiLimbahDihindariRp: estimasiLimbah,
        items: {
          create: itemsToSave,
        },
      },
      include: { items: { include: { menu: true } } },
    });
  }

  async updateItems(
    id: string,
    dto: z.infer<typeof patchMenuHarianItemSchema>,
    expectedVersion: number,
  ) {
    const mh = await this.prisma.menuHarian.findUnique({ where: { id } });
    if (!mh) {
      throw new DomainException('NOT_FOUND', 'Menu harian tidak ditemukan');
    }
    if (mh.version !== expectedVersion) {
      throw new DomainException(
        'VERSION_CONFLICT',
        'Versi menu harian tidak cocok',
      );
    }
    if (mh.status !== StatusMenuHarian.draft) {
      throw new DomainException(
        'STATE_CONFLICT',
        'Hanya menu harian berstatus draft yang dapat diubah',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.menuHarianItem.deleteMany({ where: { menuHarianId: id } });
      await tx.menuHarianItem.createMany({
        data: dto.items.map((item) => ({
          menuHarianId: id,
          menuId: item.menuId,
          targetPorsi: item.targetPorsi,
          alasan: 'Diperbarui pada draft',
        })),
      });

      return tx.menuHarian.update({
        where: { id },
        data: { version: { increment: 1 } },
        include: { items: { include: { menu: true } } },
      });
    });
  }

  async realisasi(
    id: string,
    dto: z.infer<typeof realisasiMenuHarianSchema>,
    actor: { id: string; role: string; runId?: string },
  ) {
    const mh = await this.prisma.menuHarian.findUnique({
      where: { id },
    });
    if (!mh) {
      throw new DomainException('NOT_FOUND', 'Menu harian tidak ditemukan');
    }

    const serviceDateStr = formatDateOnly(mh.tanggal);
    const reqByBahan = new Map<string, number>();

    for (const sold of dto.items) {
      const menu = await this.prisma.menu.findUnique({
        where: { id: sold.menuId },
        include: { resepItems: true },
      });
      if (!menu) {
        throw new DomainException(
          'NOT_FOUND',
          `Menu ${sold.menuId} tidak ditemukan`,
        );
      }

      for (const ri of menu.resepItems) {
        const qtyUsed =
          (sold.porsiTerjual *
            Number(ri.qty) *
            (1 + Number(ri.susutPct) / 100)) /
          menu.jumlahPorsiResep;
        reqByBahan.set(
          ri.bahanId,
          (reqByBahan.get(ri.bahanId) ?? 0) + qtyUsed,
        );
      }
    }

    const requirements = Array.from(reqByBahan.entries()).map(
      ([bahanId, qtyNeeded]) => ({ bahanId, qtyNeeded }),
    );

    return this.prisma.$transaction(async (tx) => {
      const mutations = await this.stokService.consumeFefoInTx(
        tx,
        requirements,
        {
          serviceDateStr,
          menuHarianId: mh.id,
          referensiTipe: 'menu_harian',
          referensiId: mh.id,
          allowPartial: dto.allowPartial,
          actorId: actor.id,
          actorType: actor.role === 'agen' ? 'agent' : 'user',
          runId: actor.runId,
        },
      );

      return { menuHarianId: mh.id, mutationsCount: mutations.length, mutations };
    });
  }
}
