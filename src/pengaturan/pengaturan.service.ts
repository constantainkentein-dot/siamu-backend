import { Injectable, Optional } from '@nestjs/common';
import { ReadCacheService } from '../common/cache/read-cache.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface BobotSkor {
  r: number;
  g: number;
  c: number;
}

export interface DefaultSettings {
  ambang_kedaluwarsa_hari: number;
  bobot_skor: BobotSkor;
  min_porsi: number;
  max_porsi_per_menu: number;
  jumlah_menu_harian: number;
  target_margin_pct: number;
  metode_hpp_default: 'fefo' | 'rata_rata_tertimbang' | 'harga_beli_terakhir';
  step_harga_rp: number;
  batas_ubah_harga_pct: number;
  max_umur_harga_hari: number;
  masa_berlaku_approval_jam: number;
  ambang_alert_koreksi_rp: number;
  klaim_diizinkan: string[];
}

export const DEFAULT_SETTINGS: DefaultSettings = {
  ambang_kedaluwarsa_hari: 3,
  bobot_skor: { r: 0.5, g: 0.3, c: 0.2 },
  min_porsi: 5,
  max_porsi_per_menu: 50,
  jumlah_menu_harian: 4,
  target_margin_pct: 40,
  metode_hpp_default: 'fefo',
  step_harga_rp: 500,
  batas_ubah_harga_pct: 30,
  max_umur_harga_hari: 30,
  masa_berlaku_approval_jam: 24,
  ambang_alert_koreksi_rp: 100000,
  klaim_diizinkan: [],
};

@Injectable()
export class PengaturanService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly readCache?: ReadCacheService,
  ) {}

  async getAll(): Promise<DefaultSettings & Record<string, unknown>> {
    const load = async () => {
      const rows = await this.prisma.pengaturan.findMany();
      const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS };
      for (const row of rows) {
        merged[row.kunci] = row.nilai;
      }
      return merged as DefaultSettings & Record<string, unknown>;
    };

    if (!this.readCache) return load();
    const ttlMs = this.readCache.getDefaultTtlMs() > 0 ? Math.max(this.readCache.getDefaultTtlMs() * 3, 30_000) : 0;
    return this.readCache.getOrSet(
      { namespace: 'pengaturan', key: 'all', ttlMs },
      load,
    );
  }

  async get<K extends keyof DefaultSettings>(
    kunci: K,
  ): Promise<DefaultSettings[K]> {
    const load = async () => {
      const row = await this.prisma.pengaturan.findUnique({ where: { kunci } });
      if (!row) {
        return DEFAULT_SETTINGS[kunci];
      }
      return row.nilai as DefaultSettings[K];
    };

    if (!this.readCache) return load();
    const ttlMs = this.readCache.getDefaultTtlMs() > 0 ? Math.max(this.readCache.getDefaultTtlMs() * 3, 30_000) : 0;
    return this.readCache.getOrSet(
      { namespace: 'pengaturan', key: String(kunci), ttlMs },
      load,
    );
  }

  async updateMany(
    entries: Record<string, unknown>,
    actorId: string,
  ): Promise<DefaultSettings & Record<string, unknown>> {
    await this.prisma.$transaction(async (tx) => {
      for (const [kunci, nilai] of Object.entries(entries)) {
        const jsonVal = (
          nilai === undefined ? null : JSON.parse(JSON.stringify(nilai))
        ) as Prisma.InputJsonValue;
        await tx.pengaturan.upsert({
          where: { kunci },
          create: {
            kunci,
            nilai: jsonVal,
            diubahOleh: actorId,
            diubahPada: new Date(),
          },
          update: {
            nilai: jsonVal,
            diubahOleh: actorId,
            diubahPada: new Date(),
          },
        });
      }
    });
    this.readCache?.invalidateNamespace('pengaturan');
    return this.getAll();
  }
}
