import { Injectable } from '@nestjs/common';
import { ApprovalService } from '../approval/approval.service.js';
import {
  AjukanPesananApprovalDto,
  CreatePesananDraftDto,
  EditPesananDto,
  PenerimaanPesananDto,
} from './pesanan.schemas.js';
import { DomainException } from '../common/exceptions/domain.exception.js';
import { roundHalfUp } from '../common/utils/math.util.js';
import {
  JenisApproval,
  StatusPesanan,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StokService } from '../stok/stok.service.js';

@Injectable()
export class PesananService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly approvalService: ApprovalService,
    private readonly stokService: StokService,
  ) {}

  async createDraft(
    dto: CreatePesananDraftDto,
    dibuatOlehAgen: boolean,
    warungId?: string | null,
  ) {
    const supplier = await this.prisma.supplier.findUnique({
      where: { id: dto.supplierId },
    });
    if (!supplier) {
      throw new DomainException('NOT_FOUND', 'Supplier tidak ditemukan');
    }
    if (warungId && supplier.warungId !== warungId) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Supplier bukan milik warung ini',
      );
    }

    const computedItems = dto.items.map((item) => {
      const subtotal = roundHalfUp(item.qty * item.hargaSatuan);
      return {
        bahanId: item.bahanId,
        qty: item.qty,
        satuan: item.satuan,
        hargaSatuan: item.hargaSatuan,
        subtotal,
      };
    });

    const itemsTotal = computedItems.reduce((s, i) => s + i.subtotal, 0);
    const biayaKirim = Number(supplier.biayaKirim);
    const total = itemsTotal + biayaKirim;

    const bahanList = await this.prisma.bahan.findMany({
      where: { id: { in: computedItems.map((i) => i.bahanId) } },
    });
    const bahanMap = new Map(bahanList.map((b) => [b.id, b.nama]));

    const teksLines = computedItems.map(
      (i) =>
        `- ${bahanMap.get(i.bahanId) ?? i.bahanId}: ${i.qty} ${i.satuan} (Rp ${i.subtotal.toLocaleString('id-ID')})`,
    );
    const teksPesanan = `Halo ${supplier.nama}, kami ingin memesan:\n${teksLines.join('\n')}\nTotal: Rp ${total.toLocaleString('id-ID')}`;

    return this.prisma.pesanan.create({
      data: {
        warungId: warungId ?? null,
        supplierId: supplier.id,
        usulanRestockId: dto.usulanRestockId ?? null,
        status: StatusPesanan.draft,
        biayaKirim,
        total,
        teksPesanan,
        dibuatOlehAgen,
        items: { create: computedItems },
      },
      include: { supplier: true, items: { include: { bahan: true } } },
    });
  }

  async editDraft(
    id: string,
    dto: EditPesananDto,
    expectedVersion: number,
    warungId?: string | null,
  ) {
    const existing = await this.prisma.pesanan.findUnique({
      where: { id },
      include: { supplier: true },
    });
    if (!existing) {
      throw new DomainException('NOT_FOUND', 'Pesanan tidak ditemukan');
    }
    if (warungId && existing.warungId !== warungId) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Pesanan bukan milik warung ini',
      );
    }
    if (existing.version !== expectedVersion) {
      throw new DomainException(
        'VERSION_CONFLICT',
        'Versi pesanan tidak cocok',
      );
    }
    if (
      existing.status !== StatusPesanan.draft &&
      existing.status !== StatusPesanan.menunggu_approval &&
      existing.status !== StatusPesanan.disetujui
    ) {
      throw new DomainException(
        'STATE_CONFLICT',
        `Pesanan pada status ${existing.status} tidak dapat diubah`,
      );
    }

    const computedItems = dto.items.map((item) => ({
      bahanId: item.bahanId,
      qty: item.qty,
      satuan: item.satuan,
      hargaSatuan: item.hargaSatuan,
      subtotal: roundHalfUp(item.qty * item.hargaSatuan),
    }));
    const itemsTotal = computedItems.reduce((s, i) => s + i.subtotal, 0);
    const total = itemsTotal + Number(existing.biayaKirim);

    return this.prisma.$transaction(async (tx) => {
      if (existing.status !== StatusPesanan.draft) {
        await this.approvalService.invalidateOpenApprovalsInTx(
          tx,
          'pesanan',
          id,
        );
      }

      await tx.pesananItem.deleteMany({ where: { pesananId: id } });
      await tx.pesananItem.createMany({
        data: computedItems.map((i) => ({ ...i, pesananId: id })),
      });

      return tx.pesanan.update({
        where: { id },
        data: {
          status: StatusPesanan.draft,
          total,
          version: { increment: 1 },
        },
        include: { supplier: true, items: { include: { bahan: true } } },
      });
    });
  }

  async ajukanApproval(
    id: string,
    dto: AjukanPesananApprovalDto,
    warungId?: string | null,
  ) {
    const pesanan = await this.prisma.pesanan.findUnique({
      where: { id },
      include: { supplier: true, items: true },
    });
    if (!pesanan) {
      throw new DomainException('NOT_FOUND', 'Pesanan tidak ditemukan');
    }
    if (warungId && pesanan.warungId !== warungId) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Pesanan bukan milik warung ini',
      );
    }
    if (pesanan.status !== StatusPesanan.draft) {
      throw new DomainException(
        'STATE_CONFLICT',
        `Pesanan harus berstatus draft untuk diajukan approval (saat ini: ${pesanan.status})`,
      );
    }

    const minOrder = Number(pesanan.supplier.minimumOrder);
    const total = Number(pesanan.total);
    if (total < minOrder && !dto.overrideMinOrder) {
      throw new DomainException(
        'MIN_ORDER_NOT_MET',
        `Total pesanan Rp ${total} di bawah minimum order Rp ${minOrder}`,
        { minimumOrder: minOrder, total, gap: roundHalfUp(minOrder - total) },
      );
    }

    const payload = this.buildCanonicalPayload(pesanan);

    return this.prisma.$transaction(async (tx) => {
      const approval = await this.approvalService.requestApprovalInTx(tx, {
        warungId: pesanan.warungId,
        jenis: JenisApproval.kirim_pesanan,
        targetTipe: 'pesanan',
        targetId: pesanan.id,
        payload,
      });

      const updated = await tx.pesanan.update({
        where: { id: pesanan.id },
        data: {
          status: StatusPesanan.menunggu_approval,
          version: { increment: 1 },
        },
      });

      return { pesanan: updated, approval };
    });
  }

  async kirim(id: string, warungId?: string | null) {
    const pesanan = await this.prisma.pesanan.findUnique({
      where: { id },
      include: { supplier: true, items: true },
    });
    if (!pesanan) {
      throw new DomainException('NOT_FOUND', 'Pesanan tidak ditemukan');
    }
    if (warungId && pesanan.warungId !== warungId) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Pesanan bukan milik warung ini',
      );
    }

    const currentPayload = this.buildCanonicalPayload(pesanan);

    return this.approvalService.assertValidAndExecute(
      'pesanan',
      pesanan.id,
      currentPayload,
      async (tx) => {
        return tx.pesanan.update({
          where: { id: pesanan.id },
          data: {
            status: StatusPesanan.terkirim,
            version: { increment: 1 },
          },
          include: { supplier: true, items: true },
        });
      },
    );
  }

  async penerimaan(
    id: string,
    dto: PenerimaanPesananDto,
    penggunaId: string,
    warungId?: string | null,
  ) {
    const pesanan = await this.prisma.pesanan.findUnique({
      where: { id },
      include: { items: { include: { bahan: true } } },
    });
    if (!pesanan) {
      throw new DomainException('NOT_FOUND', 'Pesanan tidak ditemukan');
    }
    if (warungId && pesanan.warungId !== warungId) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Pesanan bukan milik warung ini',
      );
    }
    if (pesanan.status !== StatusPesanan.terkirim) {
      throw new DomainException(
        'STATE_CONFLICT',
        'Penerimaan hanya dapat dicatat untuk pesanan berstatus terkirim',
      );
    }

    const rows =
      dto.items && dto.items.length > 0
        ? await Promise.all(
            dto.items.map(async (i) => {
              const bahan = await this.prisma.bahan.findUnique({
                where: { id: i.bahanId },
              });
              return {
                namaBahan: bahan?.nama ?? i.bahanId,
                bahanId: i.bahanId,
                qty: i.qty,
                satuan: i.satuan,
                hargaTotal: i.hargaTotal,
                tglKedaluwarsa: i.tglKedaluwarsa ?? null,
              };
            }),
          )
        : pesanan.items.map((i) => ({
            namaBahan: i.bahan.nama,
            bahanId: i.bahanId,
            qty: Number(i.qty),
            satuan: i.satuan,
            hargaTotal: Number(i.subtotal),
            tglKedaluwarsa: null,
          }));

    const impor = await this.stokService.createImpor(
      {
        tipe: 'manual',
        supplierId: pesanan.supplierId,
        nomorNota: dto.nomorNota,
        rows,
      },
      penggunaId,
      warungId ?? pesanan.warungId,
    );

    await this.prisma.pesanan.update({
      where: { id: pesanan.id },
      data: {
        status: StatusPesanan.diterima,
        version: { increment: 1 },
      },
    });

    return { pesananId: pesanan.id, impor };
  }

  async batal(id: string, warungId?: string | null) {
    const pesanan = await this.prisma.pesanan.findUnique({ where: { id } });
    if (!pesanan) {
      throw new DomainException('NOT_FOUND', 'Pesanan tidak ditemukan');
    }
    if (warungId && pesanan.warungId !== warungId) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Pesanan bukan milik warung ini',
      );
    }
    if (
      pesanan.status !== StatusPesanan.draft &&
      pesanan.status !== StatusPesanan.menunggu_approval &&
      pesanan.status !== StatusPesanan.disetujui
    ) {
      throw new DomainException(
        'STATE_CONFLICT',
        `Pesanan pada status ${pesanan.status} tidak dapat dibatalkan`,
      );
    }

    return this.prisma.$transaction(async (tx) => {
      await this.approvalService.invalidateOpenApprovalsInTx(tx, 'pesanan', id);
      return tx.pesanan.update({
        where: { id },
        data: {
          status: StatusPesanan.dibatalkan,
          version: { increment: 1 },
        },
      });
    });
  }

  private buildCanonicalPayload(pesanan: {
    id: string;
    supplierId: string;
    total: unknown;
    biayaKirim: unknown;
    items: Array<{
      bahanId: string;
      qty: unknown;
      satuan: string;
      hargaSatuan: unknown;
      subtotal: unknown;
    }>;
  }) {
    return {
      pesananId: pesanan.id,
      supplierId: pesanan.supplierId,
      biayaKirim: Number(pesanan.biayaKirim),
      total: Number(pesanan.total),
      items: [...pesanan.items]
        .sort((a, b) => a.bahanId.localeCompare(b.bahanId))
        .map((i) => ({
          bahanId: i.bahanId,
          qty: Number(i.qty),
          satuan: i.satuan,
          hargaSatuan: Number(i.hargaSatuan),
          subtotal: Number(i.subtotal),
        })),
    };
  }
}
