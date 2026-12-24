import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { hashPassword } from '../src/auth/utils/password.util.js';
import { addDays, getJakartaDateString, parseDateOnly } from '../src/common/utils/date.util.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import {
  KeluhanHarga,
  KendalaTambah,
  PeranPengguna,
  SatuanDasar,
  StatusBatchStok,
  StatusEvaluasi,
  TipeHariEvaluasi,
  TipeMutasiStok,
} from '../src/generated/prisma/enums.js';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is not set');
}

const pool = new Pool({ connectionString });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

async function resetAndSeedDemo() {
  const todayStr = getJakartaDateString();
  const todayDate = parseDateOnly(todayStr);
  const password = process.env.SEED_PASSWORD || 'siamu!Database';
  const passwordHash = await hashPassword(password);

  // Clean business tables in FK-safe order
  await prisma.$transaction(async (tx) => {
    await tx.runEvent.deleteMany();
    await tx.hariLibur.deleteMany();
    await tx.pemantauanHarga.deleteMany();
    await tx.saranPenyesuaian.deleteMany();
    await tx.jawabanPertanyaan.deleteMany();
    await tx.sesiPertanyaan.deleteMany();
    await tx.evaluasiItem.deleteMany();
    await tx.evaluasiHarian.deleteMany();
    await tx.auditLog.deleteMany();
    await tx.rejectedPayload.deleteMany();
    await tx.outbox.deleteMany();
    await tx.idempotencyKey.deleteMany();
    await tx.toolCallLog.deleteMany();
    await tx.agentRun.deleteMany();
    await tx.approval.deleteMany();
    await tx.kontenMenu.deleteMany();
    await tx.permintaanUbahHarga.deleteMany();
    await tx.pesananItem.deleteMany();
    await tx.pesanan.deleteMany();
    await tx.usulanRestockOpsi.deleteMany();
    await tx.usulanRestock.deleteMany();
    await tx.menuHarianItem.deleteMany();
    await tx.menuHarian.deleteMany();
    await tx.snapshotHpp.deleteMany();
    await tx.resepItem.deleteMany();
    await tx.menu.deleteMany();
    await tx.mutasiStok.deleteMany();
    await tx.batchStok.deleteMany();
    await tx.imporStok.deleteMany();
    await tx.hargaSupplier.deleteMany();
    await tx.konversiSatuan.deleteMany();
    await tx.bahanAlias.deleteMany();
    await tx.bahan.deleteMany();
    await tx.supplier.deleteMany();
    await tx.pengaturan.deleteMany();
    await tx.refreshToken.deleteMany();
    await tx.pengguna.deleteMany();
    await tx.warung.deleteMany();
  });

  const warung = await prisma.warung.create({
    data: {
      nama: 'Warung Makan Siamu Utama',
      alamat: 'Jl. Merdeka No. 12, Jakarta',
      kontak: '081234567890',
    },
  });

  const pemilik = await prisma.pengguna.create({
    data: {
      warungId: warung.id,
      nama: 'Pemilik Warung',
      email: 'pemilik@siamu.id',
      passwordHash,
      peran: PeranPengguna.pemilik,
      kontak: '081234567890',
    },
  });

  if (process.env.SEED_INCLUDE_STAF === 'true') {
    await prisma.pengguna.create({
      data: {
        warungId: warung.id,
        nama: 'Staf Dapur',
        email: 'staf@siamu.id',
        passwordHash,
        peran: PeranPengguna.staf,
        kontak: '081298765432',
      },
    });
  }

  // Bahan + Aliases + Konversi
  const ayam = await prisma.bahan.create({
    data: {
      warungId: warung.id,
      nama: 'Ayam Fillet',
      kategori: 'Protein',
      satuanDasar: SatuanDasar.gram,
      stokMinimum: 2000,
      umurSimpanDefaultHari: 3,
      aliases: { create: [{ alias: 'ayam potong' }, { alias: 'dada ayam' }] },
      konversi: { create: [{ satuan: 'ekor', faktorKeDasar: 1000 }] },
    },
  });

  const cabai = await prisma.bahan.create({
    data: {
      warungId: warung.id,
      nama: 'Cabai Rawit',
      kategori: 'Sayur & Bumbu',
      satuanDasar: SatuanDasar.gram,
      stokMinimum: 500,
      umurSimpanDefaultHari: 4,
      aliases: { create: [{ alias: 'cabe rawit' }] },
      konversi: { create: [{ satuan: 'ikat', faktorKeDasar: 250 }] },
    },
  });

  const minyak = await prisma.bahan.create({
    data: {
      warungId: warung.id,
      nama: 'Minyak Goreng',
      kategori: 'Sembako',
      satuanDasar: SatuanDasar.ml,
      stokMinimum: 2000,
      umurSimpanDefaultHari: 180,
    },
  });

  const beras = await prisma.bahan.create({
    data: {
      warungId: warung.id,
      nama: 'Beras Pandan Wangi',
      kategori: 'Sembako',
      satuanDasar: SatuanDasar.gram,
      stokMinimum: 5000,
      umurSimpanDefaultHari: 180,
      konversi: { create: [{ satuan: 'karung', faktorKeDasar: 5000 }] },
    },
  });

  // Batches: some expiring soon (1-2 days) for expiry-rescue demo!
  const batchAyamExpiring = await prisma.batchStok.create({
    data: {
      bahanId: ayam.id,
      qtyAwal: 3000,
      qtySisa: 3000,
      hargaPerSatuanDasar: 38,
      tglMasuk: todayDate,
      tglKedaluwarsa: parseDateOnly(addDays(todayStr, 1)),
      status: StatusBatchStok.aktif,
    },
  });

  const batchCabaiExpiring = await prisma.batchStok.create({
    data: {
      bahanId: cabai.id,
      qtyAwal: 800,
      qtySisa: 800,
      hargaPerSatuanDasar: 60,
      tglMasuk: todayDate,
      tglKedaluwarsa: parseDateOnly(addDays(todayStr, 2)),
      status: StatusBatchStok.aktif,
    },
  });

  const batchMinyak = await prisma.batchStok.create({
    data: {
      bahanId: minyak.id,
      qtyAwal: 5000,
      qtySisa: 5000,
      hargaPerSatuanDasar: 18,
      tglMasuk: todayDate,
      tglKedaluwarsa: parseDateOnly(addDays(todayStr, 90)),
      status: StatusBatchStok.aktif,
    },
  });

  const batchBeras = await prisma.batchStok.create({
    data: {
      bahanId: beras.id,
      qtyAwal: 10000,
      qtySisa: 10000,
      hargaPerSatuanDasar: 15,
      tglMasuk: todayDate,
      tglKedaluwarsa: parseDateOnly(addDays(todayStr, 120)),
      status: StatusBatchStok.aktif,
    },
  });

  await prisma.mutasiStok.createMany({
    data: [batchAyamExpiring, batchCabaiExpiring, batchMinyak, batchBeras].map(
      (b) => ({
        batchId: b.id,
        tipe: TipeMutasiStok.masuk,
        qty: b.qtyAwal,
        actorType: 'system',
        actorId: pemilik.id,
      }),
    ),
  });

  // Menus & Recipes
  const menuGeprek = await prisma.menu.create({
    data: {
      warungId: warung.id,
      nama: 'Ayam Geprek Sambal Rawit',
      kategori: 'Lauk Utama',
      jumlahPorsiResep: 10,
      kapasitasPorsi: 20,
      hargaJual: 18000,
      targetMarginPct: 50,
      resepItems: {
        create: [
          { bahanId: ayam.id, qty: 1200, satuanDasar: SatuanDasar.gram, susutPct: 5 },
          { bahanId: cabai.id, qty: 250, satuanDasar: SatuanDasar.gram, susutPct: 5 },
          { bahanId: minyak.id, qty: 400, satuanDasar: SatuanDasar.ml, susutPct: 0 },
          { bahanId: beras.id, qty: 1000, satuanDasar: SatuanDasar.gram, susutPct: 0 },
        ],
      },
    },
  });

  const menuKuning = await prisma.menu.create({
    data: {
      warungId: warung.id,
      nama: 'Ayam Goreng Kuning',
      kategori: 'Lauk Utama',
      jumlahPorsiResep: 10,
      hargaJual: 15000,
      targetMarginPct: 45,
      resepItems: {
        create: [
          { bahanId: ayam.id, qty: 1500, satuanDasar: SatuanDasar.gram, susutPct: 5 },
          { bahanId: minyak.id, qty: 500, satuanDasar: SatuanDasar.ml, susutPct: 0 },
          { bahanId: beras.id, qty: 1000, satuanDasar: SatuanDasar.gram, susutPct: 0 },
        ],
      },
    },
  });

  // Suppliers & Price Lists
  const supA = await prisma.supplier.create({
    data: {
      warungId: warung.id,
      nama: 'Supplier Sembako Jaya',
      kontakWa: '628111222333',
      leadTimeHari: 0,
      minimumOrder: 100000,
      biayaKirim: 10000,
    },
  });

  const supB = await prisma.supplier.create({
    data: {
      warungId: warung.id,
      nama: 'Pasar Induk Segar',
      kontakWa: '628555666777',
      leadTimeHari: 1,
      minimumOrder: 50000,
      biayaKirim: 0,
    },
  });

  await prisma.hargaSupplier.createMany({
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
    ],
  });

  // 14-day synthetic evaluation history (SRS-02 Section 6 & FR-DEM-01)
  for (let daysAgo = 14; daysAgo >= 1; daysAgo--) {
    const dStr = addDays(todayStr, -daysAgo);
    const dDate = parseDateOnly(dStr);
    const dow = dDate.getUTCDay();
    const tipeHari =
      dow === 0 || dow === 6
        ? TipeHariEvaluasi.AKHIR_PEKAN
        : TipeHariEvaluasi.KERJA;

    const geprekTerjual = daysAgo % 3 === 0 ? 19 : 20;
    const geprekHabis = geprekTerjual === 20;
    const kuningTerjual = 13 + (daysAgo % 4); // 13..16 of 20 (consistent leftovers)

    await prisma.evaluasiHarian.create({
      data: {
        warungId: warung.id,
        tanggal: dDate,
        tipeHari,
        status: StatusEvaluasi.SELESAI,
        pemicu: 'SEEDER_14H',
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
              keluhanHarga: KeluhanHarga.TIDAK_ADA,
              kendalaTambah: KendalaTambah.TERBATAS_KAPASITAS,
            },
            {
              menuId: menuKuning.id,
              porsiDisiapkan: 20,
              porsiTerjual: kuningTerjual,
              porsiSisa: 20 - kuningTerjual,
              sellThroughPersen: (kuningTerjual / 20) * 100,
              kehabisan: false,
              pemintaTakTerlayani: 0,
              keluhanHarga: KeluhanHarga.TIDAK_ADA,
              kendalaTambah: KendalaTambah.BISA_TAMBAH,
            },
          ],
        },
      },
    });
  }

  // Seed national holidays around competition window (Dec 2026 - Jan 2027)
  await prisma.hariLibur.createMany({
    data: [
      { tanggal: parseDateOnly('2026-12-25'), nama: 'Hari Raya Natal', nasional: true },
      { tanggal: parseDateOnly('2027-01-01'), nama: 'Tahun Baru Masehi 2027', nasional: true },
    ],
    skipDuplicates: true,
  });

  console.log(
    `Demo reset & seed complete! Warung: ${warung.nama} | Pemilik: ${pemilik.email}${process.env.SEED_INCLUDE_STAF === 'true' ? ' | Staf: staf@siamu.id' : ''}`,
  );
}

resetAndSeedDemo()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
