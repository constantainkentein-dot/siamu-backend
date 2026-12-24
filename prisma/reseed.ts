import 'dotenv/config';
import { randomBytes, scrypt as scryptCallback } from 'node:crypto';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';

const scrypt = promisify(scryptCallback);

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const derivedKey = (await scrypt(password, salt, 64)) as Buffer;
  return `${salt}:${derivedKey.toString('hex')}`;
}

function getJakartaDateString(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

function parseDateOnly(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00.000Z`);
}

function addDays(dateStr: string, days: number): string {
  const d = parseDateOnly(dateStr);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function loadPrismaClient() {
  const candidates = [
    '../dist/generated/prisma/client.js',
    '../dist/src/generated/prisma/client.js',
    '../src/generated/prisma/client.ts',
    '../src/generated/prisma/client.js',
  ];

  for (const rel of candidates) {
    const absUrl = new URL(rel, import.meta.url);
    if (existsSync(absUrl)) {
      return (await import(absUrl.href)) as {
        PrismaClient: new (opts: { adapter: PrismaPg }) => any;
      };
    }
  }

  throw new Error(
    'Generated PrismaClient not found in dist/generated or src/generated',
  );
}

async function resetMastraMemorySchema(pool: Pool): Promise<number> {
  try {
    const res = await pool.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'mastra'`,
    );
    if (res.rows.length === 0) return 0;

    const qualified = res.rows
      .map((r) => `"mastra"."${r.tablename.replace(/"/g, '""')}"`)
      .join(', ');
    await pool.query(`TRUNCATE TABLE ${qualified} RESTART IDENTITY CASCADE`);
    return res.rows.length;
  } catch {
    return 0;
  }
}

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set');
  }

  const { PrismaClient } = await loadPrismaClient();
  const pool = new Pool({ connectionString });
  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });

  try {
    const todayStr = getJakartaDateString();
    const todayDate = parseDateOnly(todayStr);

    const ownerEmail =
      process.env.SEED_OWNER_EMAIL?.trim() || 'pemilik@siamu.id';
    const ownerName =
      process.env.SEED_OWNER_NAME?.trim() || 'Pemilik Warung';
    const rawPassword = process.env.SEED_PASSWORD?.trim() || 'siamu!Database';
    const passwordHash = await hashPassword(rawPassword);

    // 1. Clean all existing business tables in FK-safe order (without creating any staf user)
    await prisma.$transaction(async (tx: any) => {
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

    const clearedMastraTables = await resetMastraMemorySchema(pool);

    // 2. Seed Warung & single Pemilik account (no Staf user)
    const warung = await prisma.warung.create({
      data: {
        nama: 'Warung Makan Siamu Utama',
        alamat: 'Jl. Merdeka No. 12, Jakarta',
        kontak: '081234567890',
        jamBuka: '08:00',
        jamTutup: '20:00',
        langkahPorsi: 1,
        bufferPersen: 10,
      },
    });

    const pemilik = await prisma.pengguna.create({
      data: {
        warungId: warung.id,
        nama: ownerName,
        email: ownerEmail,
        passwordHash,
        peran: 'pemilik',
        kontak: '081234567890',
        aktif: true,
      },
    });

    // 3. Seed Bahan, Aliases & Unit Conversions
    const ayam = await prisma.bahan.create({
      data: {
        warungId: warung.id,
        nama: 'Ayam Fillet',
        kategori: 'Protein',
        satuanDasar: 'gram',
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
        satuanDasar: 'gram',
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
        satuanDasar: 'ml',
        stokMinimum: 2000,
        umurSimpanDefaultHari: 180,
        konversi: { create: [{ satuan: 'liter', faktorKeDasar: 1000 }] },
      },
    });

    const beras = await prisma.bahan.create({
      data: {
        warungId: warung.id,
        nama: 'Beras Pandan Wangi',
        kategori: 'Sembako',
        satuanDasar: 'gram',
        stokMinimum: 5000,
        umurSimpanDefaultHari: 180,
        konversi: { create: [{ satuan: 'karung', faktorKeDasar: 5000 }] },
      },
    });

    const telur = await prisma.bahan.create({
      data: {
        warungId: warung.id,
        nama: 'Telur Ayam',
        kategori: 'Protein',
        satuanDasar: 'pcs',
        stokMinimum: 30,
        umurSimpanDefaultHari: 14,
        aliases: { create: [{ alias: 'telor ayam' }] },
        konversi: { create: [{ satuan: 'tray', faktorKeDasar: 30 }] },
      },
    });

    const tahu = await prisma.bahan.create({
      data: {
        warungId: warung.id,
        nama: 'Tahu Putih',
        kategori: 'Protein Nabati',
        satuanDasar: 'pcs',
        stokMinimum: 20,
        umurSimpanDefaultHari: 2,
        aliases: { create: [{ alias: 'tahu sutera' }] },
      },
    });

    // 4. Seed Active Stock Batches (including near-expiry FEFO batches)
    const batches = await Promise.all([
      prisma.batchStok.create({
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
      prisma.batchStok.create({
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
      prisma.batchStok.create({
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
      prisma.batchStok.create({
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
      prisma.batchStok.create({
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
      prisma.batchStok.create({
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

    await prisma.mutasiStok.createMany({
      data: batches.map((b: any) => ({
        batchId: b.id,
        tipe: 'masuk',
        qty: b.qtyAwal,
        actorType: 'system',
        actorId: pemilik.id,
      })),
    });

    // 5. Seed Menus with Recipes & Step-by-Step Cooking Guides
    const menuGeprek = await prisma.menu.create({
      data: {
        warungId: warung.id,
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

    const menuKuning = await prisma.menu.create({
      data: {
        warungId: warung.id,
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

    const menuTahuTelur = await prisma.menu.create({
      data: {
        warungId: warung.id,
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

    // 6. Seed Suppliers & Price Lists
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

    // 7. Seed 14-day synthetic evaluation history + Holidays
    for (let daysAgo = 14; daysAgo >= 1; daysAgo--) {
      const dStr = addDays(todayStr, -daysAgo);
      const dDate = parseDateOnly(dStr);
      const dow = dDate.getUTCDay();
      const tipeHari = dow === 0 || dow === 6 ? 'AKHIR_PEKAN' : 'KERJA';

      const geprekTerjual = daysAgo % 3 === 0 ? 19 : 20;
      const geprekHabis = geprekTerjual === 20;
      const kuningTerjual = 13 + (daysAgo % 4);

      await prisma.evaluasiHarian.create({
        data: {
          warungId: warung.id,
          tanggal: dDate,
          tipeHari,
          status: 'SELESAI',
          pemicu: 'RESEED_14H',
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

    await prisma.hariLibur.createMany({
      data: [
        { tanggal: parseDateOnly('2026-12-25'), nama: 'Hari Raya Natal', nasional: true },
        { tanggal: parseDateOnly('2027-01-01'), nama: 'Tahun Baru Masehi 2027', nasional: true },
      ],
      skipDuplicates: true,
    });

    console.log(
      [
        'Reseed selesai (seluruh data lama, user lama/staf, dan refresh token telah dihapus/direvoke):',
        `- Warung: ${warung.nama} (${warung.id})`,
        `- Pemilik: ${pemilik.email} (peran=${pemilik.peran}, password=${process.env.SEED_PASSWORD ? 'dari env SEED_PASSWORD' : 'default siamu!Database'})`,
        `- Bahan: 6 | BatchStok: ${batches.length} | Menu: 3 | Supplier: 2 | Riwayat Evaluasi: 14 hari`,
        `- Mastra tables cleared: ${clearedMastraTables}`,
      ].join('\n'),
    );
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
