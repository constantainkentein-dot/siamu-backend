import { Injectable } from '@nestjs/common';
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
  ) {}

  async getSummary(tanggal?: string) {
    const todayStr = tanggal ?? getJakartaDateString();
    const todayDate = parseDateOnly(todayStr);
    const ambangHari = await this.pengaturan.get('ambang_kedaluwarsa_hari');
    const expiryLimitDate = parseDateOnly(addDays(todayStr, ambangHari));

    const [
      totalBahanAktif,
      activeBatches,
      menuHariIni,
      approvalMenunggu,
      pesananCounts,
      totalLimbahAgg,
      recentAgentRuns,
    ] = await Promise.all([
      this.prisma.bahan.count({ where: { aktif: true } }),
      this.prisma.batchStok.findMany({
        where: {
          status: StatusBatchStok.aktif,
          qtySisa: { gt: 0 },
        },
        include: { bahan: { select: { id: true, nama: true, satuanDasar: true } } },
        orderBy: { tglKedaluwarsa: 'asc' },
      }),
      this.prisma.menuHarian.findFirst({
        where: {
          tanggal: todayDate,
          status: { not: StatusMenuHarian.ditolak },
        },
        include: {
          items: { include: { menu: { select: { id: true, nama: true, hargaJual: true } } } },
        },
      }),
      this.prisma.approval.findMany({
        where: { status: StatusApproval.menunggu },
        orderBy: { dimintaPada: 'desc' },
        take: 10,
      }),
      this.prisma.pesanan.groupBy({
        by: ['status'],
        _count: { id: true },
      }),
      this.prisma.menuHarian.aggregate({
        where: { status: { not: StatusMenuHarian.ditolak } },
        _sum: { estimasiLimbahDihindariRp: true },
      }),
      this.prisma.agentRun.findMany({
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
