import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { DomainException } from '../common/exceptions/domain.exception.js';
import { getJakartaDateString, parseDateOnly } from '../common/utils/date.util.js';
import {
  ceilToStep,
  hashCanonical,
  roundHalfUp,
  roundHalfUpDecimals,
} from '../common/utils/math.util.js';
import {
  MetodeHpp,
  Prisma,
  StatusBatchStok,
} from '../generated/prisma/client.js';
import { PengaturanService } from '../pengaturan/pengaturan.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

export type HppMethodInput = 'FEFO_BATCH' | 'WEIGHTED_AVG' | 'LAST_PURCHASE';

export const hitungHppSchema = z.object({
  menuIds: z.array(z.string().uuid()).min(1),
  metode: z.enum(['FEFO_BATCH', 'WEIGHTED_AVG', 'LAST_PURCHASE']).optional(),
  allowIncomplete: z.boolean().optional(),
  persistSnapshot: z.boolean().optional().default(true),
});

export interface HppItemBreakdown {
  bahanId: string;
  namaBahan: string;
  qtyResep: number;
  susutPct: number;
  qtyEfektif: number;
  hargaPerSatuanDasar: number | null;
  biayaTotalResep: number;
  costSource: 'batch' | 'supplier_price' | 'missing';
}

export interface HppResult {
  calcId: string;
  menuId: string;
  namaMenu: string;
  metode: HppMethodInput;
  hpp: number;
  hargaJual: number;
  marginRp: number;
  marginPct: number;
  targetMarginPct: number;
  diBawahTarget: boolean;
  suggestedPrice: number | null;
  incomplete: boolean;
  missingBahan: Array<{ bahanId: string; nama: string }>;
  breakdown: HppItemBreakdown[];
  inputHash: string;
  computedAt: string;
}

@Injectable()
export class HppService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pengaturan: PengaturanService,
  ) {}

  async hitung(dto: z.infer<typeof hitungHppSchema>): Promise<HppResult[]> {
    const defaultMetode = await this.pengaturan.get('metode_hpp_default');
    const globalTargetMargin = await this.pengaturan.get('target_margin_pct');
    const stepHargaRp = await this.pengaturan.get('step_harga_rp');
    const metode: HppMethodInput =
      dto.metode ?? this.enumToInputMethod(defaultMetode);

    const results: HppResult[] = [];
    const todayStr = getJakartaDateString();
    const todayDate = parseDateOnly(todayStr);

    for (const menuId of dto.menuIds) {
      const menu = await this.prisma.menu.findUnique({
        where: { id: menuId },
        include: {
          resepItems: {
            include: { bahan: true },
            orderBy: { bahanId: 'asc' },
          },
        },
      });
      if (!menu) {
        throw new DomainException('NOT_FOUND', `Menu ${menuId} tidak ditemukan`);
      }

      const breakdown: HppItemBreakdown[] = [];
      const missingBahan: Array<{ bahanId: string; nama: string }> = [];
      let totalBiayaResep = 0;

      for (const item of menu.resepItems) {
        const qtyResep = Number(item.qty);
        const susutPct = Number(item.susutPct);
        const qtyEfektif = qtyResep * (1 + susutPct / 100);

        const cost = await this.resolveIngredientCost(
          item.bahanId,
          metode,
          qtyEfektif,
          todayDate,
        );

        if (cost.unitCost === null) {
          missingBahan.push({ bahanId: item.bahanId, nama: item.bahan.nama });
          breakdown.push({
            bahanId: item.bahanId,
            namaBahan: item.bahan.nama,
            qtyResep,
            susutPct,
            qtyEfektif: roundHalfUpDecimals(qtyEfektif, 4),
            hargaPerSatuanDasar: null,
            biayaTotalResep: 0,
            costSource: 'missing',
          });
          continue;
        }

        const biayaBahan = qtyEfektif * cost.unitCost;
        totalBiayaResep += biayaBahan;

        breakdown.push({
          bahanId: item.bahanId,
          namaBahan: item.bahan.nama,
          qtyResep,
          susutPct,
          qtyEfektif: roundHalfUpDecimals(qtyEfektif, 4),
          hargaPerSatuanDasar: roundHalfUpDecimals(cost.unitCost, 4),
          biayaTotalResep: roundHalfUp(biayaBahan),
          costSource: cost.source,
        });
      }

      if (missingBahan.length > 0 && !dto.allowIncomplete) {
        throw new DomainException(
          'COST_INCOMPLETE',
          'Terdapat bahan tanpa data harga atau stok',
          { menuId: menu.id, missingBahan },
        );
      }

      const hppRaw = totalBiayaResep / menu.jumlahPorsiResep;
      const hpp = roundHalfUp(hppRaw);
      const hargaJual = Number(menu.hargaJual);
      const marginRp = hargaJual - hpp;
      const marginPct =
        hargaJual > 0
          ? roundHalfUpDecimals(((hargaJual - hpp) / hargaJual) * 100, 1)
          : 0;

      const targetMarginPct =
        Number(menu.targetMarginPct) > 0
          ? Number(menu.targetMarginPct)
          : globalTargetMargin;
      const diBawahTarget = marginPct < targetMarginPct;

      let suggestedPrice: number | null = null;
      if (targetMarginPct > 0 && targetMarginPct < 100 && hpp > 0) {
        const rawSuggested = hpp / (1 - targetMarginPct / 100);
        suggestedPrice = ceilToStep(rawSuggested, stepHargaRp);
      }

      const inputHash = hashCanonical({
        menuId: menu.id,
        jumlahPorsiResep: menu.jumlahPorsiResep,
        hargaJual,
        metode,
        breakdown: breakdown.map((b) => ({
          bahanId: b.bahanId,
          qtyResep: b.qtyResep,
          susutPct: b.susutPct,
          hargaPerSatuanDasar: b.hargaPerSatuanDasar,
        })),
      });

      const computedAt = new Date();
      let calcId = inputHash.slice(0, 16);

      if (dto.persistSnapshot !== false) {
        const snapshot = await this.prisma.snapshotHpp.create({
          data: {
            menuId: menu.id,
            tanggal: todayDate,
            metode: this.inputMethodToEnum(metode),
            hpp,
            hargaJual,
            marginRp,
            marginPct,
            rincian: breakdown as unknown as Prisma.InputJsonValue,
            inputHash,
            computedAt,
          },
        });
        calcId = snapshot.id;
      }

      results.push({
        calcId,
        menuId: menu.id,
        namaMenu: menu.nama,
        metode,
        hpp,
        hargaJual,
        marginRp,
        marginPct,
        targetMarginPct,
        diBawahTarget,
        suggestedPrice,
        incomplete: missingBahan.length > 0,
        missingBahan,
        breakdown,
        inputHash,
        computedAt: computedAt.toISOString(),
      });
    }

    return results;
  }

  getSnapshots(menuId?: string, limit = 50) {
    return this.prisma.snapshotHpp.findMany({
      where: menuId ? { menuId } : undefined,
      orderBy: [{ tanggal: 'desc' }, { computedAt: 'desc' }],
      take: limit,
    });
  }

  private async resolveIngredientCost(
    bahanId: string,
    metode: HppMethodInput,
    qtyNeeded: number,
    todayDate: Date,
  ): Promise<{ unitCost: number | null; source: 'batch' | 'supplier_price' | 'missing' }> {
    const validBatches = await this.prisma.batchStok.findMany({
      where: {
        bahanId,
        status: StatusBatchStok.aktif,
        qtySisa: { gt: 0 },
        OR: [{ tglKedaluwarsa: null }, { tglKedaluwarsa: { gte: todayDate } }],
      },
      orderBy: [{ tglKedaluwarsa: 'asc' }, { tglMasuk: 'asc' }, { id: 'asc' }],
    });

    if (validBatches.length > 0) {
      if (metode === 'FEFO_BATCH') {
        let remaining = qtyNeeded;
        let costSum = 0;
        let takenSum = 0;
        for (const b of validBatches) {
          if (remaining <= 0) break;
          const take = Math.min(Number(b.qtySisa), remaining);
          costSum += take * Number(b.hargaPerSatuanDasar);
          takenSum += take;
          remaining -= take;
        }
        if (takenSum > 0) {
          return { unitCost: costSum / takenSum, source: 'batch' };
        }
      } else if (metode === 'WEIGHTED_AVG') {
        let totalQty = 0;
        let totalCost = 0;
        for (const b of validBatches) {
          const q = Number(b.qtySisa);
          totalQty += q;
          totalCost += q * Number(b.hargaPerSatuanDasar);
        }
        if (totalQty > 0) {
          return { unitCost: totalCost / totalQty, source: 'batch' };
        }
      } else if (metode === 'LAST_PURCHASE') {
        const latest = [...validBatches].sort(
          (a, b) => b.tglMasuk.getTime() - a.tglMasuk.getTime(),
        )[0];
        if (latest) {
          return {
            unitCost: Number(latest.hargaPerSatuanDasar),
            source: 'batch',
          };
        }
      }
    }

    // Fallback: latest active supplier price
    const supplierPrice = await this.prisma.hargaSupplier.findFirst({
      where: {
        bahanId,
        berlakuDari: { lte: todayDate },
        supplier: { aktif: true },
      },
      orderBy: { berlakuDari: 'desc' },
    });

    if (supplierPrice && Number(supplierPrice.isiKemasanSatuanDasar) > 0) {
      return {
        unitCost:
          Number(supplierPrice.harga) /
          Number(supplierPrice.isiKemasanSatuanDasar),
        source: 'supplier_price',
      };
    }

    return { unitCost: null, source: 'missing' };
  }

  private inputMethodToEnum(m: HppMethodInput): MetodeHpp {
    switch (m) {
      case 'FEFO_BATCH':
        return MetodeHpp.fefo;
      case 'WEIGHTED_AVG':
        return MetodeHpp.rata_rata_tertimbang;
      case 'LAST_PURCHASE':
        return MetodeHpp.harga_beli_terakhir;
    }
  }

  private enumToInputMethod(
    m: 'fefo' | 'rata_rata_tertimbang' | 'harga_beli_terakhir',
  ): HppMethodInput {
    switch (m) {
      case 'fefo':
        return 'FEFO_BATCH';
      case 'rata_rata_tertimbang':
        return 'WEIGHTED_AVG';
      case 'harga_beli_terakhir':
        return 'LAST_PURCHASE';
    }
  }
}
