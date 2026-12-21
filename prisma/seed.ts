import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { hashPassword } from '../src/auth/utils/password.util.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { PeranPengguna, SatuanDasar } from '../src/generated/prisma/enums.js';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is not set');
}

const pool = new Pool({ connectionString });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

async function main() {
  const defaultPassword = process.env.SEED_PASSWORD || 'siamu!Database';
  const passwordHash = await hashPassword(defaultPassword);

  const pemilik = await prisma.pengguna.upsert({
    where: { email: 'pemilik@siamu.id' },
    update: { passwordHash, aktif: true },
    create: {
      nama: 'Pemilik Warung',
      email: 'pemilik@siamu.id',
      passwordHash,
      peran: PeranPengguna.pemilik,
      kontak: '081234567890',
      aktif: true,
    },
  });

  const staf = await prisma.pengguna.upsert({
    where: { email: 'staf@siamu.id' },
    update: { passwordHash, aktif: true },
    create: {
      nama: 'Staf Dapur',
      email: 'staf@siamu.id',
      passwordHash,
      peran: PeranPengguna.staf,
      kontak: '081298765432',
      aktif: true,
    },
  });

  // Seed sample bahan if none exist
  const bahanCount = await prisma.bahan.count();
  if (bahanCount === 0) {
    const ayam = await prisma.bahan.create({
      data: {
        nama: 'Ayam Potong',
        kategori: 'Protein',
        satuanDasar: SatuanDasar.gram,
        stokMinimum: 2000,
        umurSimpanDefaultHari: 3,
      },
    });
    const minyak = await prisma.bahan.create({
      data: {
        nama: 'Minyak Goreng',
        kategori: 'Minyak',
        satuanDasar: SatuanDasar.ml,
        stokMinimum: 1000,
        umurSimpanDefaultHari: 180,
      },
    });
    const bumbu = await prisma.bahan.create({
      data: {
        nama: 'Bumbu Kuning',
        kategori: 'Bumbu',
        satuanDasar: SatuanDasar.gram,
        stokMinimum: 500,
        umurSimpanDefaultHari: 7,
      },
    });

    const menu = await prisma.menu.create({
      data: {
        nama: 'Ayam Goreng Kuning',
        kategori: 'Lauk Utama',
        jumlahPorsiResep: 10,
        hargaJual: 15000,
        targetMarginPct: 50,
        resepItems: {
          create: [
            {
              bahanId: ayam.id,
              qty: 1500,
              satuanDasar: SatuanDasar.gram,
              susutPct: 5,
            },
            {
              bahanId: minyak.id,
              qty: 500,
              satuanDasar: SatuanDasar.ml,
              susutPct: 0,
            },
            {
              bahanId: bumbu.id,
              qty: 300,
              satuanDasar: SatuanDasar.gram,
              susutPct: 0,
            },
          ],
        },
      },
    });

    const supplier = await prisma.supplier.create({
      data: {
        nama: 'Supplier Sembako Jaya',
        kontakWa: '628111222333',
        leadTimeHari: 1,
        minimumOrder: 100000,
        biayaKirim: 10000,
      },
    });

    await prisma.hargaSupplier.createMany({
      data: [
        {
          supplierId: supplier.id,
          bahanId: ayam.id,
          harga: 36000,
          satuanKemasan: 'kg',
          isiKemasanSatuanDasar: 1000,
        },
        {
          supplierId: supplier.id,
          bahanId: minyak.id,
          harga: 18000,
          satuanKemasan: 'liter',
          isiKemasanSatuanDasar: 1000,
        },
        {
          supplierId: supplier.id,
          bahanId: bumbu.id,
          harga: 20000,
          satuanKemasan: 'kg',
          isiKemasanSatuanDasar: 1000,
        },
      ],
    });

    console.log(`Seeded sample menu (${menu.nama}) & supplier (${supplier.nama})`);
  }

  console.log(`Seeded users: ${pemilik.email} (pemilik), ${staf.email} (staf)`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
