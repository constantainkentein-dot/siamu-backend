import { Injectable, Optional } from '@nestjs/common';
import { z } from 'zod';
import { ReadCacheService } from '../common/cache/read-cache.service.js';
import { DomainException } from '../common/exceptions/domain.exception.js';
import { getJakartaDateString, parseDateOnly } from '../common/utils/date.util.js';
import { Prisma, SatuanDasar } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  addAliasSchema,
  addHargaSupplierSchema,
  addKonversiSchema,
  createBahanSchema,
  createMenuSchema,
  createSupplierSchema,
  updateBahanSchema,
  updateMenuSchema,
  updateSupplierSchema,
  upsertResepSchema,
} from './master-data.schemas.js';

@Injectable()
export class MasterDataService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly readCache?: ReadCacheService,
  ) {}

  // --- Bahan ---
  listBahan(limit = 50, cursor?: string, warungId?: string | null) {
    const load = () =>
      this.prisma.bahan.findMany({
        where: warungId ? { warungId } : undefined,
        take: limit,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
        include: { aliases: true, konversi: true },
        orderBy: { id: 'asc' },
      });

    if (!this.readCache) return load();
    return this.readCache.getOrSet(
      { namespace: 'bahan', warungId, key: `${limit}:${cursor ?? ''}` },
      load,
    );
  }

  async createBahan(
    dto: z.infer<typeof createBahanSchema>,
    warungId?: string | null,
  ) {
    const created = await this.prisma.bahan.create({
      data: {
        warungId: warungId ?? null,
        nama: dto.nama,
        kategori: dto.kategori ?? null,
        satuanDasar: dto.satuanDasar as SatuanDasar,
        stokMinimum: dto.stokMinimum,
        umurSimpanDefaultHari: dto.umurSimpanDefaultHari ?? null,
      },
      include: { aliases: true, konversi: true },
    });
    this.readCache?.invalidateWarung(warungId);
    return created;
  }

  async updateBahan(
    id: string,
    dto: z.infer<typeof updateBahanSchema>,
    expectedVersion: number,
    warungId?: string | null,
  ) {
    const existing = await this.prisma.bahan.findUnique({ where: { id } });
    if (!existing) throw new DomainException('NOT_FOUND', 'Bahan tidak ditemukan');
    if (warungId && existing.warungId !== warungId) {
      throw new DomainException('FORBIDDEN_ROLE', 'Bahan bukan milik warung ini');
    }
    if (existing.version !== expectedVersion) {
      throw new DomainException('VERSION_CONFLICT', 'Versi bahan tidak cocok');
    }

    return this.prisma.bahan.update({
      where: { id },
      data: {
        ...dto,
        version: { increment: 1 },
      },
      include: { aliases: true, konversi: true },
    });
  }

  async addBahanAlias(
    bahanId: string,
    dto: z.infer<typeof addAliasSchema>,
    warungId?: string | null,
  ) {
    const existing = await this.prisma.bahan.findUnique({ where: { id: bahanId } });
    if (!existing) throw new DomainException('NOT_FOUND', 'Bahan tidak ditemukan');
    if (warungId && existing.warungId !== warungId) {
      throw new DomainException('FORBIDDEN_ROLE', 'Bahan bukan milik warung ini');
    }

    return this.prisma.bahanAlias.upsert({
      where: {
        bahanId_alias: { bahanId, alias: dto.alias.toLowerCase() },
      },
      create: { bahanId, alias: dto.alias.toLowerCase() },
      update: {},
    });
  }

  async addBahanKonversi(
    bahanId: string,
    dto: z.infer<typeof addKonversiSchema>,
    warungId?: string | null,
  ) {
    const existing = await this.prisma.bahan.findUnique({ where: { id: bahanId } });
    if (!existing) throw new DomainException('NOT_FOUND', 'Bahan tidak ditemukan');
    if (warungId && existing.warungId !== warungId) {
      throw new DomainException('FORBIDDEN_ROLE', 'Bahan bukan milik warung ini');
    }

    return this.prisma.konversiSatuan.upsert({
      where: {
        bahanId_satuan: { bahanId, satuan: dto.satuan.toLowerCase() },
      },
      create: {
        bahanId,
        satuan: dto.satuan.toLowerCase(),
        faktorKeDasar: dto.faktorKeDasar,
      },
      update: { faktorKeDasar: dto.faktorKeDasar },
    });
  }

  // --- Menu & Resep ---
  listMenu(limit = 50, cursor?: string, warungId?: string | null) {
    const load = () =>
      this.prisma.menu.findMany({
        where: warungId ? { warungId } : undefined,
        take: limit,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
        include: { resepItems: { include: { bahan: true } } },
        orderBy: { id: 'asc' },
      });

    if (!this.readCache) return load();
    return this.readCache.getOrSet(
      { namespace: 'menu', warungId, key: `${limit}:${cursor ?? ''}` },
      load,
    );
  }

  async createMenu(
    dto: z.infer<typeof createMenuSchema>,
    warungId?: string | null,
  ) {
    const created = await this.prisma.menu.create({
      data: {
        warungId: warungId ?? null,
        nama: dto.nama,
        kategori: dto.kategori ?? null,
        deskripsi: dto.deskripsi ?? null,
        fotoUrl: dto.fotoUrl ?? null,
        estimasiMenit: dto.estimasiMenit ?? null,
        ...(dto.langkahMasak
          ? { langkahMasak: dto.langkahMasak as unknown as Prisma.InputJsonValue }
          : {}),
        jumlahPorsiResep: dto.jumlahPorsiResep,
        hargaJual: dto.hargaJual,
        targetMarginPct: dto.targetMarginPct,
      },
      include: { resepItems: true },
    });
    this.readCache?.invalidateWarung(warungId);
    return created;
  }

  async updateMenu(
    id: string,
    dto: z.infer<typeof updateMenuSchema>,
    expectedVersion: number,
    warungId?: string | null,
  ) {
    const existing = await this.prisma.menu.findUnique({ where: { id } });
    if (!existing) throw new DomainException('NOT_FOUND', 'Menu tidak ditemukan');
    if (warungId && existing.warungId !== warungId) {
      throw new DomainException('FORBIDDEN_ROLE', 'Menu bukan milik warung ini');
    }
    if (existing.version !== expectedVersion) {
      throw new DomainException('VERSION_CONFLICT', 'Versi menu tidak cocok');
    }

    const { langkahMasak, ...rest } = dto;
    return this.prisma.menu.update({
      where: { id },
      data: {
        ...rest,
        ...(langkahMasak !== undefined
          ? {
              langkahMasak:
                langkahMasak === null
                  ? Prisma.DbNull
                  : (langkahMasak as unknown as Prisma.InputJsonValue),
            }
          : {}),
        version: { increment: 1 },
      },
      include: { resepItems: true },
    });
  }

  async upsertResep(
    menuId: string,
    dto: z.infer<typeof upsertResepSchema>,
    warungId?: string | null,
  ) {
    const menu = await this.prisma.menu.findUnique({ where: { id: menuId } });
    if (!menu) throw new DomainException('NOT_FOUND', 'Menu tidak ditemukan');
    if (warungId && menu.warungId !== warungId) {
      throw new DomainException('FORBIDDEN_ROLE', 'Menu bukan milik warung ini');
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.resepItem.deleteMany({ where: { menuId } });
      await tx.resepItem.createMany({
        data: dto.items.map((item) => ({
          menuId,
          bahanId: item.bahanId,
          qty: item.qty,
          satuanDasar: item.satuanDasar as SatuanDasar,
          susutPct: item.susutPct,
        })),
      });
      return tx.menu.findUnique({
        where: { id: menuId },
        include: { resepItems: { include: { bahan: true } } },
      });
    });
  }

  // --- Supplier & Harga Supplier ---
  listSupplier(limit = 50, cursor?: string, warungId?: string | null) {
    const load = () =>
      this.prisma.supplier.findMany({
        where: warungId ? { warungId } : undefined,
        take: limit,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
        include: { hargaSuppliers: { include: { bahan: true } } },
        orderBy: { id: 'asc' },
      });

    if (!this.readCache) return load();
    return this.readCache.getOrSet(
      { namespace: 'supplier', warungId, key: `${limit}:${cursor ?? ''}` },
      load,
    );
  }

  async createSupplier(
    dto: z.infer<typeof createSupplierSchema>,
    warungId?: string | null,
  ) {
    const created = await this.prisma.supplier.create({
      data: {
        warungId: warungId ?? null,
        nama: dto.nama,
        kontakWa: dto.kontakWa ?? null,
        leadTimeHari: dto.leadTimeHari,
        minimumOrder: dto.minimumOrder,
        biayaKirim: dto.biayaKirim,
      },
    });
    this.readCache?.invalidateWarung(warungId);
    return created;
  }

  async updateSupplier(
    id: string,
    dto: z.infer<typeof updateSupplierSchema>,
    expectedVersion: number,
    warungId?: string | null,
  ) {
    const existing = await this.prisma.supplier.findUnique({ where: { id } });
    if (!existing) {
      throw new DomainException('NOT_FOUND', 'Supplier tidak ditemukan');
    }
    if (warungId && existing.warungId !== warungId) {
      throw new DomainException('FORBIDDEN_ROLE', 'Supplier bukan milik warung ini');
    }
    if (existing.version !== expectedVersion) {
      throw new DomainException('VERSION_CONFLICT', 'Versi supplier tidak cocok');
    }

    return this.prisma.supplier.update({
      where: { id },
      data: {
        ...dto,
        version: { increment: 1 },
      },
    });
  }

  async addHargaSupplier(
    supplierId: string,
    dto: z.infer<typeof addHargaSupplierSchema>,
    warungId?: string | null,
  ) {
    const supplier = await this.prisma.supplier.findUnique({
      where: { id: supplierId },
    });
    if (!supplier) {
      throw new DomainException('NOT_FOUND', 'Supplier tidak ditemukan');
    }
    if (warungId && supplier.warungId !== warungId) {
      throw new DomainException('FORBIDDEN_ROLE', 'Supplier bukan milik warung ini');
    }

    const berlakuDari = parseDateOnly(
      dto.berlakuDari ?? getJakartaDateString(),
    );

    return this.prisma.hargaSupplier.create({
      data: {
        supplierId,
        bahanId: dto.bahanId,
        harga: dto.harga,
        satuanKemasan: dto.satuanKemasan,
        isiKemasanSatuanDasar: dto.isiKemasanSatuanDasar,
        berlakuDari,
        sumber: dto.sumber ?? 'manual',
      },
    });
  }
}
