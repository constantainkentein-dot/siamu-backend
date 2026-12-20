import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { DomainException } from '../common/exceptions/domain.exception.js';
import {
  addDays,
  diffDays,
  formatDateOnly,
  getJakartaDateString,
  parseDateOnly,
} from '../common/utils/date.util.js';
import { roundHalfUp, roundHalfUpDecimals } from '../common/utils/math.util.js';
import { StatusBatchStok } from '../generated/prisma/enums.js';
import { PengaturanService } from '../pengaturan/pengaturan.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

export const hitungRestockSchema = z.object({
  menuHarianId: z.string().uuid(),
  tglDibutuhkan: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export interface SupplierLineQuote {
  usulanId: string;
  bahanId: string;
  namaBahan: string;
  qtyKurang: number;
  supplierId: string;
  namaSupplier: string;
  packs: number;
  qtyOrderDasar: number;
  satuanKemasan: string;
  hargaKemasan: number;
  lineTotal: number;
  leadTimeHari: number;
  isStale: boolean;
  isLate: boolean;
}

export interface RestockOptionSummary {
  type: 'CHEAPEST_PER_ITEM' | 'SINGLE_SUPPLIER';
  supplierId: string | null;
  namaSupplier: string | null;
  lines: SupplierLineQuote[];
  subtotal: number;
  biayaKirim: number;
  total: number;
  maxLeadTimeHari: number;
  isLate: boolean;
  minOrderNotMet: Array<{
    supplierId: string;
    namaSupplier: string;
    minimumOrder: number;
    currentTotal: number;
    gap: number;
  }>;
  recommended: boolean;
}

@Injectable()
export class RestockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pengaturan: PengaturanService,
  ) {}

  async hitung(dto: z.infer<typeof hitungRestockSchema>) {
    const mh = await this.prisma.menuHarian.findUnique({
      where: { id: dto.menuHarianId },
      include: {
        items: {
          include: {
            menu: {
              include: {
                resepItems: { include: { bahan: true } },
              },
            },
          },
        },
      },
    });
    if (!mh) {
      throw new DomainException('NOT_FOUND', 'Menu harian tidak ditemukan');
    }

    const todayStr = getJakartaDateString();
    const todayDate = parseDateOnly(todayStr);
    const serviceDateStr = formatDateOnly(mh.tanggal);
    const tglDibutuhkanStr = dto.tglDibutuhkan ?? serviceDateStr;
    const tglDibutuhkanDate = parseDateOnly(tglDibutuhkanStr);
    const maxUmurHargaHari = await this.pengaturan.get('max_umur_harga_hari');

    // 1. Aggregate N_i (need from targetPorsi)
    const needMap = new Map<
      string,
      { nama: string; stokMinimum: number; need: number }
    >();
    for (const item of mh.items) {
      for (const ri of item.menu.resepItems) {
        const qtyNeeded =
          (item.targetPorsi *
            Number(ri.qty) *
            (1 + Number(ri.susutPct) / 100)) /
          item.menu.jumlahPorsiResep;
        const prev = needMap.get(ri.bahanId);
        if (prev) {
          prev.need += qtyNeeded;
        } else {
          needMap.set(ri.bahanId, {
            nama: ri.bahan.nama,
            stokMinimum: Number(ri.bahan.stokMinimum),
            need: qtyNeeded,
          });
        }
      }
    }

    // 2. Compute S_i = max(0, N_i + M_i - A_i)
    const shortages: Array<{
      bahanId: string;
      namaBahan: string;
      qtyKurang: number;
    }> = [];

    for (const [bahanId, info] of needMap.entries()) {
      const batches = await this.prisma.batchStok.findMany({
        where: {
          bahanId,
          status: StatusBatchStok.aktif,
          qtySisa: { gt: 0 },
          OR: [
            { tglKedaluwarsa: null },
            { tglKedaluwarsa: { gte: mh.tanggal } },
          ],
        },
      });
      const available = batches.reduce((s, b) => s + Number(b.qtySisa), 0);
      const shortage = Math.max(0, info.need + info.stokMinimum - available);
      if (shortage > 0) {
        shortages.push({
          bahanId,
          namaBahan: info.nama,
          qtyKurang: roundHalfUpDecimals(shortage, 4),
        });
      }
    }

    // 3. Persist UsulanRestock & UsulanRestockOpsi
    const allQuotesByBahan = new Map<string, SupplierLineQuote[]>();
    const usulanRecords = [];

    for (const s of shortages) {
      const hargaList = await this.prisma.hargaSupplier.findMany({
        where: {
          bahanId: s.bahanId,
          berlakuDari: { lte: todayDate },
          supplier: { aktif: true },
        },
        include: { supplier: true },
        orderBy: [{ berlakuDari: 'desc' }],
      });

      // Keep latest price per supplier
      const latestBySupplier = new Map<string, (typeof hargaList)[number]>();
      for (const h of hargaList) {
        if (!latestBySupplier.has(h.supplierId)) {
          latestBySupplier.set(h.supplierId, h);
        }
      }

      const usulan = await this.prisma.usulanRestock.create({
        data: {
          menuHarianId: mh.id,
          bahanId: s.bahanId,
          qtyKurang: s.qtyKurang,
          tglDibutuhkan: tglDibutuhkanDate,
        },
      });

      const quotes: SupplierLineQuote[] = [];
      for (const h of latestBySupplier.values()) {
        const isi = Number(h.isiKemasanSatuanDasar);
        if (isi <= 0) continue;
        const packs = Math.ceil(s.qtyKurang / isi);
        const hargaKemasan = Number(h.harga);
        const lineTotal = roundHalfUp(packs * hargaKemasan);
        const ageDays = diffDays(formatDateOnly(h.berlakuDari), todayStr);
        const arrivalStr = addDays(todayStr, h.supplier.leadTimeHari);
        const isLate = diffDays(tglDibutuhkanStr, arrivalStr) > 0;

        quotes.push({
          usulanId: usulan.id,
          bahanId: s.bahanId,
          namaBahan: s.namaBahan,
          qtyKurang: s.qtyKurang,
          supplierId: h.supplierId,
          namaSupplier: h.supplier.nama,
          packs,
          qtyOrderDasar: roundHalfUpDecimals(packs * isi, 4),
          satuanKemasan: h.satuanKemasan,
          hargaKemasan,
          lineTotal,
          leadTimeHari: h.supplier.leadTimeHari,
          isStale: ageDays > maxUmurHargaHari,
          isLate,
        });
      }

      quotes.sort((a, b) => {
        if (a.lineTotal !== b.lineTotal) return a.lineTotal - b.lineTotal;
        if (a.leadTimeHari !== b.leadTimeHari) {
          return a.leadTimeHari - b.leadTimeHari;
        }
        return a.supplierId.localeCompare(b.supplierId);
      });

      for (let idx = 0; idx < quotes.length; idx++) {
        const q = quotes[idx];
        await this.prisma.usulanRestockOpsi.create({
          data: {
            usulanId: usulan.id,
            supplierId: q.supplierId,
            qtyOrder: q.packs,
            hargaSatuan: q.hargaKemasan,
            total: q.lineTotal,
            peringkat: idx + 1,
            dipilih: idx === 0,
          },
        });
      }

      allQuotesByBahan.set(s.bahanId, quotes);
      usulanRecords.push({ usulan, quotes });
    }

    const options = await this.buildComparisonOptions(
      shortages,
      allQuotesByBahan,
    );

    return {
      menuHarianId: mh.id,
      tglDibutuhkan: tglDibutuhkanStr,
      shortages,
      options,
    };
  }

  async getOpsi(menuHarianId: string) {
    const usulans = await this.prisma.usulanRestock.findMany({
      where: { menuHarianId },
      include: {
        bahan: true,
        opsi: {
          include: { supplier: true },
          orderBy: { peringkat: 'asc' },
        },
      },
    });
    if (usulans.length === 0) {
      throw new DomainException(
        'NOT_FOUND',
        'Usulan restock untuk menu harian ini tidak ditemukan',
      );
    }
    return usulans;
  }

  private async buildComparisonOptions(
    shortages: Array<{ bahanId: string; namaBahan: string; qtyKurang: number }>,
    allQuotesByBahan: Map<string, SupplierLineQuote[]>,
  ): Promise<RestockOptionSummary[]> {
    if (shortages.length === 0) return [];

    const suppliers = await this.prisma.supplier.findMany({
      where: { aktif: true },
    });
    const supplierMap = new Map(suppliers.map((s) => [s.id, s]));

    const options: RestockOptionSummary[] = [];

    // 1. CHEAPEST_PER_ITEM
    const cheapestLines: SupplierLineQuote[] = [];
    for (const s of shortages) {
      const q = (allQuotesByBahan.get(s.bahanId) ?? [])[0];
      if (q) cheapestLines.push(q);
    }
    if (cheapestLines.length === shortages.length) {
      options.push(
        this.summarizeOption('CHEAPEST_PER_ITEM', null, null, cheapestLines, supplierMap),
      );
    }

    // 2. SINGLE_SUPPLIER for each supplier covering all shortage items
    for (const sup of suppliers) {
      const lines: SupplierLineQuote[] = [];
      let coversAll = true;
      for (const s of shortages) {
        const match = (allQuotesByBahan.get(s.bahanId) ?? []).find(
          (q) => q.supplierId === sup.id,
        );
        if (!match) {
          coversAll = false;
          break;
        }
        lines.push(match);
      }
      if (coversAll) {
        options.push(
          this.summarizeOption('SINGLE_SUPPLIER', sup.id, sup.nama, lines, supplierMap),
        );
      }
    }

    // Recommend cheapest total that is neither LATE nor MIN_ORDER_NOT_MET (BR-39)
    const eligible = options
      .filter((o) => !o.isLate && o.minOrderNotMet.length === 0)
      .sort((a, b) => {
        if (a.total !== b.total) return a.total - b.total;
        if (a.maxLeadTimeHari !== b.maxLeadTimeHari) {
          return a.maxLeadTimeHari - b.maxLeadTimeHari;
        }
        return (a.supplierId ?? '').localeCompare(b.supplierId ?? '');
      });

    if (eligible.length > 0) {
      eligible[0].recommended = true;
    }

    return options;
  }

  private summarizeOption(
    type: 'CHEAPEST_PER_ITEM' | 'SINGLE_SUPPLIER',
    supplierId: string | null,
    namaSupplier: string | null,
    lines: SupplierLineQuote[],
    supplierMap: Map<
      string,
      { id: string; nama: string; minimumOrder: unknown; biayaKirim: unknown; leadTimeHari: number }
    >,
  ): RestockOptionSummary {
    const subtotalBySupplier = new Map<string, number>();
    let subtotal = 0;
    let isLate = false;
    let maxLeadTimeHari = 0;

    for (const l of lines) {
      subtotal += l.lineTotal;
      subtotalBySupplier.set(
        l.supplierId,
        (subtotalBySupplier.get(l.supplierId) ?? 0) + l.lineTotal,
      );
      if (l.isLate) isLate = true;
      if (l.leadTimeHari > maxLeadTimeHari) maxLeadTimeHari = l.leadTimeHari;
    }

    let biayaKirim = 0;
    const minOrderNotMet: RestockOptionSummary['minOrderNotMet'] = [];

    for (const [supId, supTotal] of subtotalBySupplier.entries()) {
      const sup = supplierMap.get(supId);
      if (!sup) continue;
      biayaKirim += Number(sup.biayaKirim);
      const minOrder = Number(sup.minimumOrder);
      if (supTotal < minOrder) {
        minOrderNotMet.push({
          supplierId: sup.id,
          namaSupplier: sup.nama,
          minimumOrder: minOrder,
          currentTotal: supTotal,
          gap: roundHalfUp(minOrder - supTotal),
        });
      }
    }

    return {
      type,
      supplierId,
      namaSupplier,
      lines,
      subtotal,
      biayaKirim,
      total: subtotal + biayaKirim,
      maxLeadTimeHari,
      isLate,
      minOrderNotMet,
      recommended: false,
    };
  }
}
