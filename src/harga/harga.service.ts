import { Injectable } from '@nestjs/common';
import { ApprovalService } from '../approval/approval.service.js';
import { CreatePermintaanUbahHargaDto } from './harga.schemas.js';
import { DomainException } from '../common/exceptions/domain.exception.js';
import { roundHalfUpDecimals } from '../common/utils/math.util.js';
import {
  JenisApproval,
  PeranPengguna,
  StatusPermintaanUbahHarga,
} from '../generated/prisma/enums.js';
import { HppService } from '../hpp/hpp.service.js';
import { PengaturanService } from '../pengaturan/pengaturan.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class HargaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pengaturan: PengaturanService,
    private readonly approvalService: ApprovalService,
    private readonly hppService: HppService,
  ) {}

  async createRequest(
    dto: CreatePermintaanUbahHargaDto,
    actorRole: PeranPengguna,
    warungId?: string | null,
  ) {
    const menu = await this.prisma.menu.findUnique({
      where: { id: dto.menuId },
    });
    if (!menu) {
      throw new DomainException('NOT_FOUND', 'Menu tidak ditemukan');
    }
    if (warungId && menu.warungId && menu.warungId !== warungId) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Menu bukan milik warung ini',
      );
    }

    const hargaLama = Number(menu.hargaJual);
    const batasPct = await this.pengaturan.get('batas_ubah_harga_pct');
    const changePct =
      hargaLama > 0
        ? Math.abs(((dto.hargaBaru - hargaLama) / hargaLama) * 100)
        : 0;

    if (changePct > batasPct) {
      const canOverride =
        dto.overrideBatas === true && actorRole === PeranPengguna.pemilik;
      if (!canOverride) {
        throw new DomainException(
          'VALIDATION_FAILED',
          `Perubahan harga ${roundHalfUpDecimals(changePct, 1)}% melebihi batas ±${batasPct}%`,
          { hargaLama, hargaBaru: dto.hargaBaru, batasPct },
        );
      }
    }

    // Compute new margin pct using current HPP if available
    let marginBaruPct = 0;
    try {
      const [hppRes] = await this.hppService.hitung({
        menuIds: [menu.id],
        allowIncomplete: true,
        persistSnapshot: false,
      });
      if (hppRes && dto.hargaBaru > 0) {
        marginBaruPct = roundHalfUpDecimals(
          ((dto.hargaBaru - hppRes.hpp) / dto.hargaBaru) * 100,
          2,
        );
      }
    } catch {
      marginBaruPct = 0;
    }

    return this.prisma.permintaanUbahHarga.create({
      data: {
        menuId: menu.id,
        hargaLama,
        hargaBaru: dto.hargaBaru,
        marginBaruPct,
        alasan: dto.alasan ?? null,
        status: StatusPermintaanUbahHarga.draft,
      },
    });
  }

  async ajukanApproval(id: string, warungId?: string | null) {
    const req = await this.prisma.permintaanUbahHarga.findUnique({
      where: { id },
      include: { menu: { select: { warungId: true } } },
    });
    if (!req) {
      throw new DomainException(
        'NOT_FOUND',
        'Permintaan ubah harga tidak ditemukan',
      );
    }
    const targetWarungId = req.menu?.warungId ?? warungId ?? null;
    if (warungId && req.menu?.warungId && req.menu.warungId !== warungId) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Permintaan ubah harga bukan milik warung ini',
      );
    }
    if (req.status !== StatusPermintaanUbahHarga.draft) {
      throw new DomainException(
        'STATE_CONFLICT',
        `Permintaan berada pada status ${req.status}`,
      );
    }

    const payload = this.buildCanonicalPayload(req);

    return this.prisma.$transaction(async (tx) => {
      const approval = await this.approvalService.requestApprovalInTx(tx, {
        warungId: targetWarungId,
        jenis: JenisApproval.ubah_harga,
        targetTipe: 'permintaan_ubah_harga',
        targetId: req.id,
        payload,
      });

      const updated = await tx.permintaanUbahHarga.update({
        where: { id: req.id },
        data: {
          status: StatusPermintaanUbahHarga.menunggu_approval,
          version: { increment: 1 },
        },
      });

      return { permintaan: updated, approval };
    });
  }

  async terapkan(id: string, warungId?: string | null) {
    const req = await this.prisma.permintaanUbahHarga.findUnique({
      where: { id },
      include: { menu: { select: { warungId: true } } },
    });
    if (!req) {
      throw new DomainException(
        'NOT_FOUND',
        'Permintaan ubah harga tidak ditemukan',
      );
    }
    if (warungId && req.menu?.warungId && req.menu.warungId !== warungId) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Permintaan ubah harga bukan milik warung ini',
      );
    }

    const payload = this.buildCanonicalPayload(req);

    return this.approvalService.assertValidAndExecute(
      'permintaan_ubah_harga',
      req.id,
      payload,
      async (tx) => {
        const updatedMenu = await tx.menu.update({
          where: { id: req.menuId },
          data: {
            hargaJual: req.hargaBaru,
            version: { increment: 1 },
          },
        });

        const updatedReq = await tx.permintaanUbahHarga.update({
          where: { id: req.id },
          data: {
            status: StatusPermintaanUbahHarga.diterapkan,
            version: { increment: 1 },
          },
        });

        return { permintaan: updatedReq, menu: updatedMenu };
      },
    );
  }

  private buildCanonicalPayload(req: {
    id: string;
    menuId: string;
    hargaLama: unknown;
    hargaBaru: unknown;
  }) {
    return {
      permintaanId: req.id,
      menuId: req.menuId,
      hargaLama: Number(req.hargaLama),
      hargaBaru: Number(req.hargaBaru),
    };
  }
}
