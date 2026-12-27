import { Injectable, Logger } from '@nestjs/common';
import { AuthenticatedUser } from '../auth/types/auth.types.js';
import { DomainException } from '../common/exceptions/domain.exception.js';
import { getJakartaDateString } from '../common/utils/date.util.js';
import { PrismaService } from '../prisma/prisma.service.js';

const DEFAULT_DEMO_OWNER_EMAIL = 'pemilik@siamu.id';

function parseDateOnly(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00.000Z`);
}

function addDays(dateStr: string, days: number): string {
  const d = parseDateOnly(dateStr);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export interface DemoResetResult {
  reset: boolean;
  simulasi: boolean;
  warungId: string;
  tanggalOperasional: string;
  ringkasan: {
    bahan: number;
    batchStok: number;
    menu: number;
    supplier: number;
    riwayatEvaluasiHari: number;
  };
  durasiMs: number;
}

@Injectable()
export class DemoService {
  private readonly logger = new Logger(DemoService.name);

  constructor(private readonly prisma: PrismaService) {}

  isResetEnabled(): boolean {
    return process.env.DEMO_RESET_ENABLED !== 'false';
  }

  private assertResetAllowed(user: AuthenticatedUser): string {
    if (!this.isResetEnabled()) {
      throw new DomainException(
        'DEMO_RESET_DISABLED',
        'Endpoint reset demo dinonaktifkan oleh konfigurasi server (DEMO_RESET_ENABLED=false).',
      );
    }

    if (!user.warungId) {
      throw new DomainException(
        'NOT_FOUND',
        'Akun ini tidak terikat pada warung mana pun.',
      );
    }

    const allowAnyWarung = process.env.DEMO_RESET_ALLOW_ANY_WARUNG === 'true';
    const demoOwnerEmail = (
      process.env.SEED_OWNER_EMAIL?.trim() || DEFAULT_DEMO_OWNER_EMAIL
    ).toLowerCase();

    if (!allowAnyWarung && user.email.toLowerCase() !== demoOwnerEmail) {
      throw new DomainException(
        'DEMO_ACCOUNT_REQUIRED',
        `Reset data sintetis hanya diizinkan untuk akun demo (${demoOwnerEmail}) agar data warung lain tidak terhapus.`,
      );
    }

    return user.warungId;
  }

  async resetDemoWarung(user: AuthenticatedUser): Promise<DemoResetResult> {
    const warungId = this.assertResetAllowed(user);
    const startedAt = Date.now();
    const todayStr = getJakartaDateString();
    const todayDate = parseDateOnly(todayStr);

    const summary = await this.prisma.$transaction(async (tx) => {
      const [
        existingEvaluasi,
        existingRuns,
        existingMenus,
        existingMenuHarian,
        existingPesanan,
        existingBahan,
        existingSuppliers,
      ] = await Promise.all([
        tx.evaluasiHarian.findMany({
          where: { warungId },
          select: { id: true },
        }),
        tx.agentRun.findMany({
          where: { warungId },
          select: { id: true },
        }),
        tx.menu.findMany({
          where: { warungId },
          select: { id: true },
        }),
        tx.menuHarian.findMany({
          where: { warungId },
          select: { id: true },
        }),
        tx.pesanan.findMany({
          where: { warungId },
          select: { id: true },
        }),
        tx.bahan.findMany({
          where: { warungId },
          select: { id: true },
        }),
        tx.supplier.findMany({
          where: { warungId },
          select: { id: true },
        }),
      ]);

      const evaluasiIds = existingEvaluasi.map((x) => x.id);
      const runIds = existingRuns.map((x) => x.id);
      const menuIds = existingMenus.map((x) => x.id);
      const menuHarianIds = existingMenuHarian.map((x) => x.id);
      const pesananIds = existingPesanan.map((x) => x.id);
      const bahanIds = existingBahan.map((x) => x.id);
      const supplierIds = existingSuppliers.map((x) => x.id);

      // 1. Clean tenant-scoped records in FK-safe order (preserves Warung, Pengguna, and RefreshToken)
      if (runIds.length > 0) {
        await tx.runEvent.deleteMany({ where: { runId: { in: runIds } } });
        await tx.toolCallLog.deleteMany({ where: { runId: { in: runIds } } });
      }

      const sesiWhereOr: Array<Record<string, unknown>> = [];
      if (evaluasiIds.length > 0) {
        sesiWhereOr.push({ evaluasiId: { in: evaluasiIds } });
      }
      if (runIds.length > 0) {
        sesiWhereOr.push({ runId: { in: runIds } });
      }
      if (sesiWhereOr.length > 0) {
        const sesiRows = await tx.sesiPertanyaan.findMany({
          where: { OR: sesiWhereOr },
          select: { id: true },
        });
        const sesiIds = sesiRows.map((s) => s.id);
        if (sesiIds.length > 0) {
          await tx.jawabanPertanyaan.deleteMany({
            where: { sesiId: { in: sesiIds } },
          });
          await tx.sesiPertanyaan.deleteMany({
            where: { id: { in: sesiIds } },
          });
        }
      }

      if (menuIds.length > 0) {
        await tx.pemantauanHarga.deleteMany({
          where: { menuId: { in: menuIds } },
        });
      }
      if (evaluasiIds.length > 0) {
        await tx.saranPenyesuaian.deleteMany({
          where: { evaluasiId: { in: evaluasiIds } },
        });
        await tx.evaluasiItem.deleteMany({
          where: { evaluasiId: { in: evaluasiIds } },
        });
        await tx.evaluasiHarian.deleteMany({
          where: { id: { in: evaluasiIds } },
        });
      }

      await tx.auditLog.deleteMany({ where: { warungId } });
      await tx.approval.deleteMany({ where: { warungId } });

      if (runIds.length > 0) {
        await tx.agentRun.deleteMany({ where: { id: { in: runIds } } });
      }

      if (menuHarianIds.length > 0) {
        await tx.kontenMenu.deleteMany({
          where: { menuHarianId: { in: menuHarianIds } },
        });
        const usulanRows = await tx.usulanRestock.findMany({
          where: { menuHarianId: { in: menuHarianIds } },
          select: { id: true },
        });
        const usulanIds = usulanRows.map((u) => u.id);
        if (usulanIds.length > 0) {
          await tx.usulanRestockOpsi.deleteMany({
            where: { usulanId: { in: usulanIds } },
          });
          await tx.usulanRestock.deleteMany({
            where: { id: { in: usulanIds } },
          });
        }
        await tx.menuHarianItem.deleteMany({
          where: { menuHarianId: { in: menuHarianIds } },
        });
        await tx.menuHarian.deleteMany({
          where: { id: { in: menuHarianIds } },
        });
      }

      if (menuIds.length > 0) {
        await tx.permintaanUbahHarga.deleteMany({
          where: { menuId: { in: menuIds } },
        });
        await tx.snapshotHpp.deleteMany({ where: { menuId: { in: menuIds } } });
        await tx.resepItem.deleteMany({ where: { menuId: { in: menuIds } } });
        await tx.menu.deleteMany({ where: { id: { in: menuIds } } });
      }

      if (pesananIds.length > 0) {
        await tx.pesananItem.deleteMany({
          where: { pesananId: { in: pesananIds } },
        });
        await tx.pesanan.deleteMany({ where: { id: { in: pesananIds } } });
      }

      if (bahanIds.length > 0) {
        const batchRows = await tx.batchStok.findMany({
          where: { bahanId: { in: bahanIds } },
          select: { id: true },
        });
        const batchIds = batchRows.map((b) => b.id);
        if (batchIds.length > 0) {
          await tx.mutasiStok.deleteMany({
            where: { batchId: { in: batchIds } },
          });
          await tx.batchStok.deleteMany({ where: { id: { in: batchIds } } });
        }
        await tx.hargaSupplier.deleteMany({
          where: { bahanId: { in: bahanIds } },
        });
        await tx.konversiSatuan.deleteMany({
          where: { bahanId: { in: bahanIds } },
        });
        await tx.bahanAlias.deleteMany({
          where: { bahanId: { in: bahanIds } },
        });
        await tx.bahan.deleteMany({ where: { id: { in: bahanIds } } });
      }

      if (supplierIds.length > 0) {
        await tx.imporStok.deleteMany({
          where: { supplierId: { in: supplierIds } },
        });
        await tx.supplier.deleteMany({ where: { id: { in: supplierIds } } });
      }

      // 2. Restore baseline Warung operational parameters
      await tx.warung.update({
        where: { id: warungId },
        data: {
          jamBuka: '08:00',
          jamTutup: '20:00',
          langkahPorsi: 1,
          bufferPersen: 10,
        },
      });

      // 3. Re-seed synthetic Ingredients (Bahan)
      const ayam = await tx.bahan.create({
        data: {
          warungId,
          nama: 'Ayam Fillet',
          kategori: 'Protein',
          satuanDasar: 'gram',
          stokMinimum: 2000,
          umurSimpanDefaultHari: 3,
          aliases: {
            create: [{ alias: 'ayam potong' }, { alias: 'dada ayam' }],
          },
          konversi: { create: [{ satuan: 'ekor', faktorKeDasar: 1000 }] },
        },
      });

      const cabai = await tx.bahan.create({
        data: {
          warungId,
          nama: 'Cabai Rawit',
          kategori: 'Sayur & Bumbu',
          satuanDasar: 'gram',
          stokMinimum: 500,
          umurSimpanDefaultHari: 4,
          aliases: { create: [{ alias: 'cabe rawit' }] },
          konversi: { create: [{ satuan: 'ikat', faktorKeDasar: 250 }] },
        },
      });

      const minyak = await tx.bahan.create({
        data: {
          warungId,
          nama: 'Minyak Goreng',
          kategori: 'Sembako',
          satuanDasar: 'ml',
          stokMinimum: 2000,
          umurSimpanDefaultHari: 180,
          konversi: { create: [{ satuan: 'liter', faktorKeDasar: 1000 }] },
        },
      });

      const beras = await tx.bahan.create({
        data: {
          warungId,
          nama: 'Beras Pandan Wangi',
          kategori: 'Sembako',
          satuanDasar: 'gram',
          stokMinimum: 5000,
          umurSimpanDefaultHari: 180,
          konversi: { create: [{ satuan: 'karung', faktorKeDasar: 5000 }] },
        },
      });

      const telur = await tx.bahan.create({
        data: {
          warungId,
          nama: 'Telur Ayam',
          kategori: 'Protein',
          satuanDasar: 'pcs',
          stokMinimum: 30,
          umurSimpanDefaultHari: 14,
          aliases: { create: [{ alias: 'telor ayam' }] },
          konversi: { create: [{ satuan: 'tray', faktorKeDasar: 30 }] },
        },
      });

      const tahu = await tx.bahan.create({
        data: {
          warungId,
          nama: 'Tahu Putih',
          kategori: 'Protein Nabati',
          satuanDasar: 'pcs',
          stokMinimum: 20,
          umurSimpanDefaultHari: 2,
          aliases: { create: [{ alias: 'tahu sutera' }] },
        },
      });

      // 4. Re-seed active FEFO stock batches (with near-expiry items for demo)
      const batches = await Promise.all([
        tx.batchStok.create({
          data: {
            bahanId: ayam.id,
            qtyAwal: 3500,
            qtySisa: 3500,
            hargaPerSatuanDasar: 38,
            tglMasuk: todayDate,
            tglKedaluwarsa: parseDateOnly(addDays(todayStr, 1)),
            status: 'aktif',
          },
        }),
        tx.batchStok.create({
          data: {
            bahanId: cabai.id,
            qtyAwal: 900,
            qtySisa: 900,
            hargaPerSatuanDasar: 60,
            tglMasuk: todayDate,
            tglKedaluwarsa: parseDateOnly(addDays(todayStr, 2)),
            status: 'aktif',
          },
        }),
        tx.batchStok.create({
          data: {
            bahanId: tahu.id,
            qtyAwal: 40,
            qtySisa: 40,
            hargaPerSatuanDasar: 1000,
            tglMasuk: todayDate,
            tglKedaluwarsa: parseDateOnly(addDays(todayStr, 1)),
            status: 'aktif',
          },
        }),
        tx.batchStok.create({
          data: {
            bahanId: telur.id,
            qtyAwal: 60,
            qtySisa: 60,
            hargaPerSatuanDasar: 2000,
            tglMasuk: todayDate,
            tglKedaluwarsa: parseDateOnly(addDays(todayStr, 10)),
            status: 'aktif',
          },
        }),
        tx.batchStok.create({
          data: {
            bahanId: minyak.id,
            qtyAwal: 6000,
            qtySisa: 6000,
            hargaPerSatuanDasar: 18,
            tglMasuk: todayDate,
            tglKedaluwarsa: parseDateOnly(addDays(todayStr, 90)),
            status: 'aktif',
          },
        }),
        tx.batchStok.create({
          data: {
            bahanId: beras.id,
            qtyAwal: 15000,
            qtySisa: 15000,
            hargaPerSatuanDasar: 15,
            tglMasuk: todayDate,
            tglKedaluwarsa: parseDateOnly(addDays(todayStr, 120)),
            status: 'aktif',
          },
        }),
      ]);

      await tx.mutasiStok.createMany({
        data: batches.map((b) => ({
          batchId: b.id,
          tipe: 'masuk' as const,
          qty: b.qtyAwal,
          actorType: 'system' as const,
          actorId: user.id,
        })),
      });

      // 5. Re-seed 3 synthetic Menus with recipes & step-by-step instructions
      const menuGeprek = await tx.menu.create({
        data: {
          warungId,
          nama: 'Ayam Geprek Sambal Rawit',
          kategori: 'Lauk Utama',
          deskripsi:
            'Ayam goreng krispi yang digeprek bersama sambal rawit bawang pedas segar dan nasi hangat.',
          estimasiMenit: 35,
          langkahMasak: [
            {
              langkahKe: 1,
              judul: 'Marinasi Ayam Fillet',
              instruksi:
                'Potong ayam fillet sesuai porsi lalu lumuri bumbu bawang putih dan garam selama 10 menit.',
              durasiMenit: 10,
            },
            {
              langkahKe: 2,
              judul: 'Goreng Ayam hingga Keemasan',
              instruksi:
                'Panaskan minyak goreng dengan api sedang lalu goreng ayam hingga matang merata dan renyah.',
              durasiMenit: 15,
            },
            {
              langkahKe: 3,
              judul: 'Ulek Sambal Rawit & Geprek',
              instruksi:
                'Ulek kasar cabai rawit dan bawang dengan sedikit minyak panas, lalu geprek ayam di atas sambal.',
              durasiMenit: 10,
            },
          ],
          jumlahPorsiResep: 10,
          kapasitasPorsi: 20,
          hargaJual: 18000,
          targetMarginPct: 50,
          resepItems: {
            create: [
              { bahanId: ayam.id, qty: 1200, satuanDasar: 'gram', susutPct: 5 },
              { bahanId: cabai.id, qty: 250, satuanDasar: 'gram', susutPct: 5 },
              { bahanId: minyak.id, qty: 400, satuanDasar: 'ml', susutPct: 0 },
              { bahanId: beras.id, qty: 1000, satuanDasar: 'gram', susutPct: 0 },
            ],
          },
        },
      });

      const menuKuning = await tx.menu.create({
        data: {
          warungId,
          nama: 'Ayam Goreng Kuning',
          kategori: 'Lauk Utama',
          deskripsi:
            'Ayam ungkep bumbu kuning gurih klasik dengan tekstur empuk dan aroma rempah khas warung.',
          estimasiMenit: 45,
          langkahMasak: [
            {
              langkahKe: 1,
              judul: 'Ungkep Ayam Bumbu Kuning',
              instruksi:
                'Didihkan ayam fillet bersama bumbu kuning hingga air menyusut dan bumbu meresap.',
              durasiMenit: 25,
            },
            {
              langkahKe: 2,
              judul: 'Goreng Sebentar Sebelum Saji',
              instruksi:
                'Goreng ayam yang sudah diungkep dalam minyak panas sebentar agar bagian luar sedikit garing.',
              durasiMenit: 20,
            },
          ],
          jumlahPorsiResep: 10,
          hargaJual: 15000,
          targetMarginPct: 45,
          resepItems: {
            create: [
              { bahanId: ayam.id, qty: 1500, satuanDasar: 'gram', susutPct: 5 },
              { bahanId: minyak.id, qty: 500, satuanDasar: 'ml', susutPct: 0 },
              { bahanId: beras.id, qty: 1000, satuanDasar: 'gram', susutPct: 0 },
            ],
          },
        },
      });

      const menuTahuTelur = await tx.menu.create({
        data: {
          warungId,
          nama: 'Tahu Telur Kecap Hemat',
          kategori: 'Paket Hemat',
          deskripsi:
            'Omelet tahu putih lembut siram kecap manis gurih dan taburan cabai rawit.',
          estimasiMenit: 20,
          langkahMasak: [
            {
              langkahKe: 1,
              judul: 'Kocok Telur & Potong Tahu',
              instruksi:
                'Potong tahu putih dadu kecil lalu campurkan ke dalam kocokan telur ayam.',
              durasiMenit: 5,
            },
            {
              langkahKe: 2,
              judul: 'Dadar hingga Matang Merata',
              instruksi:
                'Tuang adonan tahu telur ke minyak panas, masak kedua sisi hingga matang keemasan.',
              durasiMenit: 15,
            },
          ],
          jumlahPorsiResep: 10,
          kapasitasPorsi: 25,
          hargaJual: 12000,
          targetMarginPct: 45,
          resepItems: {
            create: [
              { bahanId: tahu.id, qty: 10, satuanDasar: 'pcs', susutPct: 0 },
              { bahanId: telur.id, qty: 10, satuanDasar: 'pcs', susutPct: 0 },
              { bahanId: minyak.id, qty: 250, satuanDasar: 'ml', susutPct: 0 },
              { bahanId: beras.id, qty: 1000, satuanDasar: 'gram', susutPct: 0 },
            ],
          },
        },
      });

      // 6. Re-seed 2 synthetic Suppliers & Price Lists (fictitious contacts per compliance guidelines)
      const supA = await tx.supplier.create({
        data: {
          warungId,
          nama: 'Supplier Sembako Jaya (Simulasi)',
          kontakWa: '628000111222',
          leadTimeHari: 0,
          minimumOrder: 100000,
          biayaKirim: 10000,
        },
      });

      const supB = await tx.supplier.create({
        data: {
          warungId,
          nama: 'Pasar Induk Segar (Simulasi)',
          kontakWa: '628000333444',
          leadTimeHari: 1,
          minimumOrder: 50000,
          biayaKirim: 0,
        },
      });

      await tx.hargaSupplier.createMany({
        data: [
          {
            supplierId: supA.id,
            bahanId: ayam.id,
            harga: 38000,
            satuanKemasan: 'kg',
            isiKemasanSatuanDasar: 1000,
            berlakuDari: todayDate,
          },
          {
            supplierId: supA.id,
            bahanId: cabai.id,
            harga: 58000,
            satuanKemasan: 'kg',
            isiKemasanSatuanDasar: 1000,
            berlakuDari: todayDate,
          },
          {
            supplierId: supA.id,
            bahanId: telur.id,
            harga: 58000,
            satuanKemasan: 'tray',
            isiKemasanSatuanDasar: 30,
            berlakuDari: todayDate,
          },
          {
            supplierId: supB.id,
            bahanId: ayam.id,
            harga: 36000,
            satuanKemasan: 'kg',
            isiKemasanSatuanDasar: 1000,
            berlakuDari: todayDate,
          },
          {
            supplierId: supB.id,
            bahanId: minyak.id,
            harga: 17500,
            satuanKemasan: 'liter',
            isiKemasanSatuanDasar: 1000,
            berlakuDari: todayDate,
          },
          {
            supplierId: supB.id,
            bahanId: beras.id,
            harga: 72000,
            satuanKemasan: 'karung',
            isiKemasanSatuanDasar: 5000,
            berlakuDari: todayDate,
          },
          {
            supplierId: supB.id,
            bahanId: tahu.id,
            harga: 950,
            satuanKemasan: 'pcs',
            isiKemasanSatuanDasar: 1,
            berlakuDari: todayDate,
          },
        ],
      });

      // 7. Re-seed 14-day synthetic evaluation history
      for (let daysAgo = 14; daysAgo >= 1; daysAgo--) {
        const dStr = addDays(todayStr, -daysAgo);
        const dDate = parseDateOnly(dStr);
        const dow = dDate.getUTCDay();
        const tipeHari = dow === 0 || dow === 6 ? 'AKHIR_PEKAN' : 'KERJA';

        const geprekTerjual = daysAgo % 3 === 0 ? 19 : 20;
        const geprekHabis = geprekTerjual === 20;
        const kuningTerjual = 13 + (daysAgo % 4);

        await tx.evaluasiHarian.create({
          data: {
            warungId,
            tanggal: dDate,
            tipeHari,
            status: 'SELESAI',
            pemicu: 'DEMO_RESET_14H',
            items: {
              create: [
                {
                  menuId: menuGeprek.id,
                  porsiDisiapkan: 20,
                  porsiTerjual: geprekTerjual,
                  porsiSisa: 20 - geprekTerjual,
                  sellThroughPersen: (geprekTerjual / 20) * 100,
                  kehabisan: geprekHabis,
                  jamHabis: geprekHabis ? '13:00' : null,
                  kecepatanHabis: geprekHabis ? 0.35 : null,
                  pemintaTakTerlayani: geprekHabis ? 3 : 0,
                  keluhanHarga: 'TIDAK_ADA',
                  kendalaTambah: 'TERBATAS_KAPASITAS',
                },
                {
                  menuId: menuKuning.id,
                  porsiDisiapkan: 20,
                  porsiTerjual: kuningTerjual,
                  porsiSisa: 20 - kuningTerjual,
                  sellThroughPersen: (kuningTerjual / 20) * 100,
                  kehabisan: false,
                  pemintaTakTerlayani: 0,
                  keluhanHarga: 'TIDAK_ADA',
                  kendalaTambah: 'BISA_TAMBAH',
                },
                {
                  menuId: menuTahuTelur.id,
                  porsiDisiapkan: 15,
                  porsiTerjual: 14,
                  porsiSisa: 1,
                  sellThroughPersen: Number(((14 / 15) * 100).toFixed(2)),
                  kehabisan: false,
                  pemintaTakTerlayani: 0,
                  keluhanHarga: 'TIDAK_ADA',
                  kendalaTambah: 'BISA_TAMBAH',
                },
              ],
            },
          },
        });
      }

      await tx.hariLibur.createMany({
        data: [
          {
            tanggal: parseDateOnly('2026-12-25'),
            nama: 'Hari Raya Natal',
            nasional: true,
          },
          {
            tanggal: parseDateOnly('2027-01-01'),
            nama: 'Tahun Baru Masehi 2027',
            nasional: true,
          },
        ],
        skipDuplicates: true,
      });

      return {
        bahan: 6,
        batchStok: batches.length,
        menu: 3,
        supplier: 2,
        riwayatEvaluasiHari: 14,
      };
    });

    const durasiMs = Date.now() - startedAt;
    this.logger.log(
      `Demo dataset reset complete for warung=${warungId} by ${user.email} in ${durasiMs}ms`,
    );

    return {
      reset: true,
      simulasi: true,
      warungId,
      tanggalOperasional: todayStr,
      ringkasan: summary,
      durasiMs,
    };
  }
}
