import { Injectable } from '@nestjs/common';
import {
  addDays,
  getJakartaDateString,
  parseDateOnly,
} from '../../common/utils/date.util.js';
import {
  roundHalfUp,
  roundHalfUpDecimals,
} from '../../common/utils/math.util.js';
import { StatusBatchStok } from '../../generated/prisma/enums.js';
import { PengaturanService } from '../../pengaturan/pengaturan.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';

export interface MenuPlanItemInput {
  menuId: string;
  targetPorsi: number;
}

export interface MenuShortfall {
  menuId: string;
  namaMenu: string;
  bahanId: string;
  namaBahan: string;
  needed: number;
  available: number;
  shortfall: number;
}

export interface MenuBelowTargetWarning {
  menuId: string;
  namaMenu: string;
  hppPerPorsi: number;
  hargaJual: number;
  marginPct: number;
  targetMarginPct: number;
}

export interface ValidatedMenuItemSummary {
  menuId: string;
  namaMenu: string;
  targetPorsi: number;
  hppPerPorsi: number;
  hargaJual: number;
  marginRp: number;
  marginPct: number;
  rescuedValueRp: number;
  batchPenyelamat: Array<{ batchId: string; nilaiRp: number; qtyUsed: number }>;
}

export interface MenuValidationResult {
  valid: boolean;
  tanggal: string;
  errors: string[];
  warnings: string[];
  shortfalls: MenuShortfall[];
  belowTargetMenus: MenuBelowTargetWarning[];
  totalRescuedValueRp: number;
  itemSummaries: ValidatedMenuItemSummary[];
}

@Injectable()
export class MenuValidator {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pengaturan: PengaturanService,
  ) {}

  /**
   * Deterministically validates a proposed daily menu plan independently of LLM output (FR-MEN-05):
   * - Active menus with recipes
   * - Never consumes expired batches (tglKedaluwarsa < serviceDate)
   * - Cumulative FEFO stock sufficiency across all plan items
   * - Deterministic HPP, margin against target, and FEFO rescued value (BR-09)
   */
  async validateMenuPlan(params: {
    tanggal?: string;
    items: MenuPlanItemInput[];
    allowShortageForRestock?: boolean;
  }): Promise<MenuValidationResult> {
    const tanggal = params.tanggal ?? getJakartaDateString();
    const serviceDate = parseDateOnly(tanggal);
    const errors: string[] = [];
    const warnings: string[] = [];
    const shortfalls: MenuShortfall[] = [];
    const belowTargetMenus: MenuBelowTargetWarning[] = [];
    const itemSummaries: ValidatedMenuItemSummary[] = [];

    if (!params.items || params.items.length === 0) {
      return {
        valid: false,
        tanggal,
        errors: ['Rencana menu minimal harus memuat 1 item menu'],
        warnings,
        shortfalls,
        belowTargetMenus,
        totalRescuedValueRp: 0,
        itemSummaries,
      };
    }

    const seenMenuIds = new Set<string>();
    for (const item of params.items) {
      if (seenMenuIds.has(item.menuId)) {
        errors.push(`Menu '${item.menuId}' duplikat dalam rencana`);
      }
      seenMenuIds.add(item.menuId);
      if (!Number.isInteger(item.targetPorsi) || item.targetPorsi <= 0) {
        errors.push(`Target porsi untuk menu '${item.menuId}' harus bilangan bulat > 0`);
      }
    }

    const ambangHari = await this.pengaturan.get('ambang_kedaluwarsa_hari');
    const globalTargetMargin = await this.pengaturan.get('target_margin_pct');
    const expiryLimitDate = parseDateOnly(addDays(tanggal, ambangHari));

    const menus = await this.prisma.menu.findMany({
      where: { id: { in: Array.from(seenMenuIds) } },
      include: { resepItems: { include: { bahan: true } } },
    });
    const menuMap = new Map(menus.map((m) => [m.id, m]));

    // Load only non-expired active batches with qtySisa > 0 (BR-02)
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

    const simBatches = activeBatches.map((b) => ({
      id: b.id,
      bahanId: b.bahanId,
      qtySisa: Number(b.qtySisa),
      hargaPerSatuanDasar: Number(b.hargaPerSatuanDasar),
      isExpiring:
        b.tglKedaluwarsa !== null &&
        b.tglKedaluwarsa.getTime() <= expiryLimitDate.getTime(),
    }));

    let totalRescuedValueRp = 0;

    for (const item of params.items) {
      const menu = menuMap.get(item.menuId);
      if (!menu) {
        errors.push(`Menu '${item.menuId}' tidak ditemukan`);
        continue;
      }
      if (!menu.aktif) {
        errors.push(`Menu '${menu.nama}' berstatus nonaktif`);
        continue;
      }
      if (menu.resepItems.length === 0) {
        errors.push(`Menu '${menu.nama}' tidak memiliki bahan resep`);
        continue;
      }

      let totalCost = 0;
      let rescuedValue = 0;
      const batchPenyelamat: Array<{
        batchId: string;
        nilaiRp: number;
        qtyUsed: number;
      }> = [];

      for (const ri of menu.resepItems) {
        const needed =
          (item.targetPorsi * Number(ri.qty) * (1 + Number(ri.susutPct) / 100)) /
          menu.jumlahPorsiResep;

        const eligible = simBatches.filter(
          (b) => b.bahanId === ri.bahanId && b.qtySisa > 0,
        );
        const available = eligible.reduce((s, b) => s + b.qtySisa, 0);

        if (available + 1e-6 < needed) {
          shortfalls.push({
            menuId: menu.id,
            namaMenu: menu.nama,
            bahanId: ri.bahanId,
            namaBahan: ri.bahan.nama,
            needed: roundHalfUpDecimals(needed, 4),
            available: roundHalfUpDecimals(available, 4),
            shortfall: roundHalfUpDecimals(needed - available, 4),
          });
          if (!params.allowShortageForRestock) {
            errors.push(
              `Stok '${ri.bahan.nama}' tidak cukup untuk ${item.targetPorsi} porsi '${menu.nama}' (butuh ${roundHalfUpDecimals(needed, 2)}, tersedia ${roundHalfUpDecimals(available, 2)})`,
            );
          } else {
            warnings.push(
              `Stok '${ri.bahan.nama}' kurang ${roundHalfUpDecimals(needed - available, 2)} untuk '${menu.nama}'; perlu draf pesanan supplier`,
            );
          }
        }

        let rem = needed;
        let usedFromBatches = 0;
        for (const b of eligible) {
          if (rem <= 0) break;
          const take = Math.min(b.qtySisa, rem);
          b.qtySisa = roundHalfUpDecimals(b.qtySisa - take, 4);
          const cost = take * b.hargaPerSatuanDasar;
          totalCost += cost;
          usedFromBatches += take;
          if (b.isExpiring && take > 0) {
            rescuedValue += cost;
            batchPenyelamat.push({
              batchId: b.id,
              nilaiRp: roundHalfUp(cost),
              qtyUsed: roundHalfUpDecimals(take, 3),
            });
          }
          rem = roundHalfUpDecimals(rem - take, 4);
        }

        // If stock is short and restock is planned, fallback to supplier price for HPP estimate
        if (rem > 0 && usedFromBatches === 0) {
          const supplierPrice = await this.prisma.hargaSupplier.findFirst({
            where: {
              bahanId: ri.bahanId,
              berlakuDari: { lte: serviceDate },
              supplier: { aktif: true },
            },
            orderBy: { berlakuDari: 'desc' },
          });
          if (
            supplierPrice &&
            Number(supplierPrice.isiKemasanSatuanDasar) > 0
          ) {
            const unitCost =
              Number(supplierPrice.harga) /
              Number(supplierPrice.isiKemasanSatuanDasar);
            totalCost += rem * unitCost;
          }
        }
      }

      const hppPerPorsi =
        item.targetPorsi > 0 ? roundHalfUp(totalCost / item.targetPorsi) : 0;
      const hargaJual = Number(menu.hargaJual);
      const marginRp = hargaJual - hppPerPorsi;
      const marginPct =
        hargaJual > 0
          ? roundHalfUpDecimals(((hargaJual - hppPerPorsi) / hargaJual) * 100, 1)
          : 0;
      const targetMarginPct =
        Number(menu.targetMarginPct) > 0
          ? Number(menu.targetMarginPct)
          : globalTargetMargin;

      if (marginPct < targetMarginPct) {
        belowTargetMenus.push({
          menuId: menu.id,
          namaMenu: menu.nama,
          hppPerPorsi,
          hargaJual,
          marginPct,
          targetMarginPct,
        });
        warnings.push(
          `Margin '${menu.nama}' (${marginPct}%) di bawah target (${targetMarginPct}%)`,
        );
      }

      const rescuedRounded = roundHalfUp(rescuedValue);
      totalRescuedValueRp += rescuedRounded;

      itemSummaries.push({
        menuId: menu.id,
        namaMenu: menu.nama,
        targetPorsi: item.targetPorsi,
        hppPerPorsi,
        hargaJual,
        marginRp,
        marginPct,
        rescuedValueRp: rescuedRounded,
        batchPenyelamat,
      });
    }

    return {
      valid: errors.length === 0,
      tanggal,
      errors,
      warnings,
      shortfalls,
      belowTargetMenus,
      totalRescuedValueRp,
      itemSummaries,
    };
  }
}
