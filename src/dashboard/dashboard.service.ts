import { Injectable, Optional } from '@nestjs/common';
import { ReadCacheService } from '../common/cache/read-cache.service.js';
import {
  addDays,
  formatDateOnly,
  getJakartaDateString,
  parseDateOnly,
} from '../common/utils/date.util.js';
import { roundHalfUp, roundHalfUpDecimals } from '../common/utils/math.util.js';
import {
  StatusApproval,
  StatusBatchStok,
  StatusMenuHarian,
  StatusPesanan,
} from '../generated/prisma/enums.js';
import { PengaturanService } from '../pengaturan/pengaturan.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pengaturan: PengaturanService,
    @Optional() private readonly readCache?: ReadCacheService,
  ) {}

  async getSummary(tanggal?: string, warungId?: string | null) {
    const todayStr = tanggal ?? getJakartaDateString();
    const compute = () => this.computeSummary(todayStr, warungId);

    if (!this.readCache) {
      return compute();
    }
    return this.readCache.getOrSet(
      { namespace: 'dashboard', warungId, key: todayStr },
      compute,
    );
  }

  private async computeSummary(todayStr: string, warungId?: string | null) {
    const todayDate = parseDateOnly(todayStr);
    const ambangHari = await this.pengaturan.get('ambang_kedaluwarsa_hari');
    const expiryLimitDate = parseDateOnly(addDays(todayStr, ambangHari));
    const warungFilter = warungId ? { warungId } : {};

    const [
      warung,
      totalBahanAktif,
      activeBatches,
      menuHariIni,
      approvalMenunggu,
      pesananCounts,
      totalLimbahAgg,
      recentAgentRuns,
    ] = await Promise.all([
      warungId
        ? this.prisma.warung.findUnique({
            where: { id: warungId },
            select: {
              id: true,
              nama: true,
              alamat: true,
              jamBuka: true,
              jamTutup: true,
            },
          })
        : Promise.resolve(null),
      this.prisma.bahan.count({ where: { aktif: true, ...warungFilter } }),
      this.prisma.batchStok.findMany({
        where: {
          status: StatusBatchStok.aktif,
          qtySisa: { gt: 0 },
          ...(warungId ? { bahan: { warungId } } : {}),
        },
        select: {
          id: true,
          bahanId: true,
          qtySisa: true,
          hargaPerSatuanDasar: true,
          tglKedaluwarsa: true,
          bahan: { select: { id: true, nama: true, satuanDasar: true } },
        },
        orderBy: { tglKedaluwarsa: 'asc' },
      }),
      this.prisma.menuHarian.findFirst({
        where: {
          tanggal: todayDate,
          status: { not: StatusMenuHarian.ditolak },
          ...warungFilter,
        },
        include: {
          items: { include: { menu: { select: { id: true, nama: true, hargaJual: true } } } },
        },
      }),
      this.prisma.approval.findMany({
        where: { status: StatusApproval.menunggu, ...warungFilter },
        orderBy: { dimintaPada: 'desc' },
        take: 10,
      }),
      this.prisma.pesanan.groupBy({
        by: ['status'],
        ...(warungId ? { where: { warungId } } : {}),
        _count: { id: true },
      }),
      this.prisma.menuHarian.aggregate({
        where: { status: { not: StatusMenuHarian.ditolak }, ...warungFilter },
        _sum: { estimasiLimbahDihindariRp: true },
      }),
      this.prisma.agentRun.findMany({
        where: warungFilter,
        orderBy: { mulai: 'desc' },
        take: 5,
        select: {
          id: true,
          pemicu: true,
          status: true,
          mulai: true,
          selesai: true,
        },
      }),
    ]);

    let expiringBatchCount = 0;
    let expiringValueRp = 0;
    const expiringBatches: Array<{
      batchId: string;
      bahanId: string;
      namaBahan: string;
      qtySisa: number;
      satuanDasar: string;
      tglKedaluwarsa: string | null;
      nilaiRp: number;
    }> = [];

    for (const b of activeBatches) {
      if (
        b.tglKedaluwarsa &&
        b.tglKedaluwarsa.getTime() >= todayDate.getTime() &&
        b.tglKedaluwarsa.getTime() <= expiryLimitDate.getTime()
      ) {
        const nilai = roundHalfUp(
          Number(b.qtySisa) * Number(b.hargaPerSatuanDasar),
        );
        expiringBatchCount++;
        expiringValueRp += nilai;
        expiringBatches.push({
          batchId: b.id,
          bahanId: b.bahanId,
          namaBahan: b.bahan.nama,
          qtySisa: roundHalfUpDecimals(Number(b.qtySisa), 3),
          satuanDasar: b.bahan.satuanDasar,
          tglKedaluwarsa: formatDateOnly(b.tglKedaluwarsa),
          nilaiRp: nilai,
        });
      }
    }

    const pesananByStatus: Record<string, number> = {
      [StatusPesanan.draft]: 0,
      [StatusPesanan.menunggu_approval]: 0,
      [StatusPesanan.disetujui]: 0,
      [StatusPesanan.terkirim]: 0,
    };
    for (const row of pesananCounts) {
      pesananByStatus[row.status] = row._count.id;
    }

    return {
      warung,
      tanggal: todayStr,
      ambangKedaluwarsaHari: ambangHari,
      stok: {
        totalBahanAktif,
        totalBatchAktif: activeBatches.length,
        expiringBatchCount,
        expiringValueRp,
        expiringBatches: expiringBatches.slice(0, 10),
      },
      menuHariIni: menuHariIni
        ? {
            id: menuHariIni.id,
            tanggal: formatDateOnly(menuHariIni.tanggal),
            status: menuHariIni.status,
            estimasiLimbahDihindariRp: Number(
              menuHariIni.estimasiLimbahDihindariRp,
            ),
            items: menuHariIni.items.map((i) => ({
              menuId: i.menuId,
              nama: i.menu.nama,
              hargaJual: Number(i.menu.hargaJual),
              targetPorsi: i.targetPorsi,
              skor: i.skor ? Number(i.skor) : null,
            })),
          }
        : null,
      approval: {
        menungguCount: approvalMenunggu.length,
        menungguList: approvalMenunggu,
      },
      pesanan: pesananByStatus,
      totalEstimasiLimbahDihindariRp: Number(
        totalLimbahAgg._sum.estimasiLimbahDihindariRp ?? 0,
      ),
      recentAgentRuns,
    };
  }
}
