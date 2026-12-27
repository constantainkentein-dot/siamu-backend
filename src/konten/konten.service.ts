import { Injectable } from '@nestjs/common';
import { ApprovalService } from '../approval/approval.service.js';
import { CreateKontenMenuDto } from './konten.schemas.js';
import { DomainException } from '../common/exceptions/domain.exception.js';
import {
  JenisApproval,
  KanalKonten,
  Prisma,
  StatusKontenMenu,
  StatusMenuHarian,
} from '../generated/prisma/client.js';
import { PengaturanService } from '../pengaturan/pengaturan.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const KNOWN_CLAIMS = ['halal', 'tanpa msg', 'non msg', 'organik', 'bebas pengawet'];

@Injectable()
export class KontenService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pengaturan: PengaturanService,
    private readonly approvalService: ApprovalService,
  ) {}

  async create(dto: CreateKontenMenuDto, warungId?: string | null) {
    const mh = await this.prisma.menuHarian.findUnique({
      where: { id: dto.menuHarianId },
      include: { items: { include: { menu: true } } },
    });
    if (!mh) {
      throw new DomainException('NOT_FOUND', 'Menu harian tidak ditemukan');
    }
    if (warungId && mh.warungId && mh.warungId !== warungId) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Menu harian bukan milik warung ini',
      );
    }
    if (mh.status === StatusMenuHarian.ditolak) {
      throw new DomainException(
        'STATE_CONFLICT',
        'Tidak dapat membuat konten untuk menu harian yang ditolak',
      );
    }

    const klaimDiizinkan = await this.pengaturan.get('klaim_diizinkan');
    const validationErrors = this.validateContent(
      dto.teks,
      dto.kanal as KanalKonten,
      mh.items.map((i) => ({
        nama: i.menu.nama,
        hargaJual: Number(i.menu.hargaJual),
      })),
      klaimDiizinkan,
    );

    const existingVersions = await this.prisma.kontenMenu.count({
      where: {
        menuHarianId: mh.id,
        kanal: dto.kanal as KanalKonten,
      },
    });

    return this.prisma.kontenMenu.create({
      data: {
        menuHarianId: mh.id,
        kanal: dto.kanal as KanalKonten,
        gaya: dto.gaya,
        versi: existingVersions + 1,
        teks: dto.teks,
        validationErrors:
          validationErrors.length > 0
            ? (validationErrors as unknown as Prisma.InputJsonValue)
            : Prisma.JsonNull,
        status: StatusKontenMenu.draft,
      },
    });
  }

  async ajukanApproval(id: string, warungId?: string | null) {
    const konten = await this.prisma.kontenMenu.findUnique({
      where: { id },
      include: {
        menuHarian: {
          include: { items: { include: { menu: true } } },
        },
      },
    });
    if (!konten) {
      throw new DomainException('NOT_FOUND', 'Konten menu tidak ditemukan');
    }
    const targetWarungId = konten.menuHarian?.warungId ?? warungId ?? null;
    if (
      warungId &&
      konten.menuHarian?.warungId &&
      konten.menuHarian.warungId !== warungId
    ) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Konten menu bukan milik warung ini',
      );
    }
    if (konten.status !== StatusKontenMenu.draft) {
      throw new DomainException(
        'STATE_CONFLICT',
        `Konten berada pada status ${konten.status}`,
      );
    }

    const errors = konten.validationErrors as string[] | null;
    if (errors && errors.length > 0) {
      throw new DomainException(
        'VALIDATION_FAILED',
        'Konten gagal validasi dan tidak dapat diajukan approval',
        { validationErrors: errors },
      );
    }

    const payload = this.buildCanonicalPayload(konten);

    return this.prisma.$transaction(async (tx) => {
      const approval = await this.approvalService.requestApprovalInTx(tx, {
        warungId: targetWarungId,
        jenis: JenisApproval.publikasi_menu,
        targetTipe: 'konten_menu',
        targetId: konten.id,
        payload,
      });

      const updated = await tx.kontenMenu.update({
        where: { id: konten.id },
        data: {
          status: StatusKontenMenu.menunggu_approval,
          version: { increment: 1 },
        },
      });

      return { konten: updated, approval };
    });
  }

  async publikasi(id: string, warungId?: string | null) {
    const konten = await this.prisma.kontenMenu.findUnique({
      where: { id },
      include: {
        menuHarian: {
          include: { items: { include: { menu: true } } },
        },
      },
    });
    if (!konten) {
      throw new DomainException('NOT_FOUND', 'Konten menu tidak ditemukan');
    }
    if (
      warungId &&
      konten.menuHarian?.warungId &&
      konten.menuHarian.warungId !== warungId
    ) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Konten menu bukan milik warung ini',
      );
    }

    const currentPayload = this.buildCanonicalPayload(konten);

    return this.approvalService.assertValidAndExecute(
      'konten_menu',
      konten.id,
      currentPayload,
      async () => {
        return {
          adapter: 'manual_copy',
          kontenId: konten.id,
          kanal: konten.kanal,
          teksSiapSalin: konten.teks,
        };
      },
    );
  }

  async tandaiTerbit(id: string, warungId?: string | null) {
    const konten = await this.prisma.kontenMenu.findUnique({
      where: { id },
      include: { menuHarian: { select: { warungId: true } } },
    });
    if (!konten) {
      throw new DomainException('NOT_FOUND', 'Konten menu tidak ditemukan');
    }
    if (
      warungId &&
      konten.menuHarian?.warungId &&
      konten.menuHarian.warungId !== warungId
    ) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Konten menu bukan milik warung ini',
      );
    }
    if (konten.status !== StatusKontenMenu.disetujui) {
      throw new DomainException(
        'STATE_CONFLICT',
        'Konten harus berstatus disetujui sebelum ditandai terbit',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.kontenMenu.update({
        where: { id },
        data: {
          status: StatusKontenMenu.dipublikasi,
          dipublikasiPada: new Date(),
          version: { increment: 1 },
        },
      });

      await tx.menuHarian.update({
        where: { id: konten.menuHarianId },
        data: {
          status: StatusMenuHarian.dipublikasi,
          version: { increment: 1 },
        },
      });

      return updated;
    });
  }

  validateContent(
    teks: string,
    kanal: KanalKonten,
    menuItems: Array<{ nama: string; hargaJual: number }>,
    klaimDiizinkan: string[],
  ): string[] {
    const errors: string[] = [];
    const maxLen = kanal === KanalKonten.story ? 300 : 1000;
    if (teks.length > maxLen) {
      errors.push(`Panjang teks melebihi batas ${maxLen} karakter untuk ${kanal}`);
    }

    const lowerText = teks.toLowerCase();

    // Check at least one daily menu item is mentioned if daily menu has items
    if (menuItems.length > 0) {
      const anyMenuMentioned = menuItems.some((m) =>
        lowerText.includes(m.nama.toLowerCase()),
      );
      if (!anyMenuMentioned) {
        errors.push('Teks tidak menyebut menu dari menu harian');
      }
    }

    // Extract price tokens (e.g. "Rp 15.000", "Rp15000", "Rp 15,000")
    const validPrices = new Set(menuItems.map((m) => Math.round(m.hargaJual)));
    const priceRegex = /rp\.?\s*([\d.,]+)/gi;
    let match: RegExpExecArray | null;
    while ((match = priceRegex.exec(teks)) !== null) {
      const numericStr = match[1].replaceAll('.', '').replaceAll(',', '');
      const parsed = Number.parseInt(numericStr, 10);
      if (Number.isFinite(parsed) && !validPrices.has(parsed)) {
        errors.push(
          `Harga Rp ${parsed.toLocaleString('id-ID')} tidak sesuai dengan harga menu di sistem`,
        );
      }
    }

    // Check unallowed claims (BR-43)
    const allowedSet = new Set(klaimDiizinkan.map((k) => k.toLowerCase()));
    for (const claim of KNOWN_CLAIMS) {
      if (lowerText.includes(claim) && !allowedSet.has(claim)) {
        errors.push(`Klaim '${claim}' tidak ada dalam daftar klaim yang diizinkan pemilik`);
      }
    }

    return errors;
  }

  private buildCanonicalPayload(konten: {
    id: string;
    menuHarianId: string;
    kanal: KanalKonten;
    teks: string;
    menuHarian: {
      items: Array<{
        menuId: string;
        menu: { nama: string; hargaJual: unknown };
      }>;
    };
  }) {
    return {
      kontenId: konten.id,
      menuHarianId: konten.menuHarianId,
      kanal: konten.kanal,
      teks: konten.teks,
      items: [...konten.menuHarian.items]
        .sort((a, b) => a.menuId.localeCompare(b.menuId))
        .map((i) => ({
          menuId: i.menuId,
          nama: i.menu.nama,
          hargaJual: Number(i.menu.hargaJual),
        })),
    };
  }
}
