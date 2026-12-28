import { Injectable, Optional } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { ReadCacheService } from '../common/cache/read-cache.service.js';
import { DecideApprovalDto } from './approval.schemas.js';
import { DomainException } from '../common/exceptions/domain.exception.js';
import { hashCanonical } from '../common/utils/math.util.js';
import {
  JenisApproval,
  PeranPengguna,
  Prisma,
  StatusApproval,
  StatusKontenMenu,
  StatusPermintaanUbahHarga,
  StatusPesanan,
} from '../generated/prisma/client.js';
import { PengaturanService } from '../pengaturan/pengaturan.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

export type ApprovalTargetTipe =
  | 'pesanan'
  | 'permintaan_ubah_harga'
  | 'konten_menu';

@Injectable()
export class ApprovalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pengaturan: PengaturanService,
    @Optional() private readonly auditService?: AuditService,
    @Optional() private readonly readCache?: ReadCacheService,
  ) {}

  list(status?: StatusApproval, warungId?: string | null) {
    const load = () =>
      this.prisma.approval.findMany({
        where: {
          ...(status ? { status } : {}),
          ...(warungId ? { warungId } : {}),
        },
        orderBy: { dimintaPada: 'desc' },
        take: 100,
      });

    if (!this.readCache) return load();
    return this.readCache.getOrSet(
      { namespace: 'approval', warungId, key: status ?? 'all' },
      load,
    );
  }

  async requestApprovalInTx(
    tx: Prisma.TransactionClient,
    params: {
      warungId?: string | null;
      jenis: JenisApproval;
      targetTipe: ApprovalTargetTipe;
      targetId: string;
      payload: unknown;
    },
  ) {
    const existingOpen = await tx.approval.findFirst({
      where: {
        targetTipe: params.targetTipe,
        targetId: params.targetId,
        status: StatusApproval.menunggu,
      },
      select: { id: true },
    });
    if (existingOpen) {
      throw new DomainException(
        'STATE_CONFLICT',
        'Sudah ada permintaan approval yang menunggu keputusan untuk target ini',
      );
    }

    const validHours = await this.pengaturan.get('masa_berlaku_approval_jam');
    const berlakuSampai = new Date(
      Date.now() + (validHours || 24) * 60 * 60 * 1000,
    );
    const payloadHash = hashCanonical(params.payload);
    const payloadSnapshot = JSON.parse(
      JSON.stringify(params.payload),
    ) as Prisma.InputJsonValue;

    let resolvedWarungId = params.warungId ?? null;
    if (!resolvedWarungId) {
      resolvedWarungId = await this.resolveTargetWarungIdInTx(
        tx,
        params.targetTipe,
        params.targetId,
      );
    }

    return tx.approval.create({
      data: {
        warungId: resolvedWarungId,
        jenis: params.jenis,
        targetTipe: params.targetTipe,
        targetId: params.targetId,
        payloadSnapshot,
        payloadHash,
        status: StatusApproval.menunggu,
        berlakuSampai,
      },
    });
  }

  private async resolveTargetWarungIdInTx(
    tx: Prisma.TransactionClient,
    targetTipe: ApprovalTargetTipe,
    targetId: string,
  ): Promise<string | null> {
    if (targetTipe === 'pesanan' && tx.pesanan?.findUnique) {
      const row = await tx.pesanan.findUnique({
        where: { id: targetId },
        select: { warungId: true },
      });
      return row?.warungId ?? null;
    }
    if (
      targetTipe === 'permintaan_ubah_harga' &&
      tx.permintaanUbahHarga?.findUnique
    ) {
      const row = await tx.permintaanUbahHarga.findUnique({
        where: { id: targetId },
        select: { menu: { select: { warungId: true } } },
      });
      return row?.menu?.warungId ?? null;
    }
    if (targetTipe === 'konten_menu' && tx.kontenMenu?.findUnique) {
      const row = await tx.kontenMenu.findUnique({
        where: { id: targetId },
        select: { menuHarian: { select: { warungId: true } } },
      });
      return row?.menuHarian?.warungId ?? null;
    }
    return null;
  }

  async invalidateOpenApprovalsInTx(
    tx: Prisma.TransactionClient,
    targetTipe: ApprovalTargetTipe,
    targetId: string,
  ) {
    await tx.approval.updateMany({
      where: {
        targetTipe,
        targetId,
        status: { in: [StatusApproval.menunggu, StatusApproval.disetujui] },
        executedAt: null,
      },
      data: {
        status: StatusApproval.kedaluwarsa,
        version: { increment: 1 },
      },
    });
  }

  async decide(
    id: string,
    dto: DecideApprovalDto,
    actor: { id: string; role: PeranPengguna; warungId?: string | null },
  ) {
    if (actor.role !== PeranPengguna.pemilik) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Hanya Pemilik yang berhak memutuskan approval',
      );
    }

    const approval = await this.prisma.approval.findUnique({ where: { id } });
    if (!approval) {
      throw new DomainException('NOT_FOUND', 'Approval tidak ditemukan');
    }
    if (actor.warungId && approval.warungId !== actor.warungId) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Approval bukan milik warung ini',
      );
    }
    if (approval.status !== StatusApproval.menunggu) {
      throw new DomainException(
        'STATE_CONFLICT',
        `Approval berada pada status ${approval.status}`,
      );
    }

    if (approval.berlakuSampai <= new Date()) {
      await this.expireApprovalAndResetTarget(approval);
      throw new DomainException(
        'APPROVAL_EXPIRED',
        'Approval sudah melewati batas waktu berlaku',
      );
    }

    const nextStatus =
      dto.putusan === 'setujui'
        ? StatusApproval.disetujui
        : dto.putusan === 'tolak'
          ? StatusApproval.ditolak
          : StatusApproval.revisi;

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.approval.update({
        where: { id },
        data: {
          status: nextStatus,
          diputuskanOleh: actor.id,
          diputuskanPada: new Date(),
          catatan: dto.catatan ?? null,
          version: { increment: 1 },
        },
      });

      await this.syncTargetStatusOnDecision(
        tx,
        approval.targetTipe as ApprovalTargetTipe,
        approval.targetId,
        dto.putusan,
      );

      if (dto.putusan === 'tolak') {
        await tx.rejectedPayload.upsert({
          where: { payloadHash: approval.payloadHash },
          create: {
            payloadHash: approval.payloadHash,
            approvalId: approval.id,
            alasan: dto.catatan ?? null,
          },
          update: {
            approvalId: approval.id,
            alasan: dto.catatan ?? null,
          },
        });
      }

      if (this.auditService) {
        await this.auditService.append(
          {
            warungId: approval.warungId,
            actorType: 'user',
            actorId: actor.id,
            aksi: 'approval.diputuskan',
            entitas: 'approval',
            entitasId: approval.id,
            detail: {
              putusan: dto.putusan,
              jenis: approval.jenis,
              targetTipe: approval.targetTipe,
              targetId: approval.targetId,
              catatan: dto.catatan ?? null,
            },
          },
          tx,
        );
      }

      if (dto.putusan === 'setujui') {
        await tx.outbox.create({
          data: {
            event: approval.jenis,
            payload: {
              approvalId: approval.id,
              targetTipe: approval.targetTipe,
              targetId: approval.targetId,
            },
          },
        });
      }

      return updated;
    });
  }

  /**
   * Execution guard (BR-52, BR-53) + atomic execution callback.
   * Persists invalidation if expired or hash mismatch before throwing.
   */
  async assertValidAndExecute<T>(
    targetTipe: ApprovalTargetTipe,
    targetId: string,
    currentPayload: unknown,
    executeInTx: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    const approval = await this.prisma.approval.findFirst({
      where: {
        targetTipe,
        targetId,
        status: {
          in: [
            StatusApproval.disetujui,
            StatusApproval.menunggu,
            StatusApproval.kedaluwarsa,
          ],
        },
      },
      include: { pemutus: { select: { peran: true } } },
      orderBy: { dimintaPada: 'desc' },
    });

    if (!approval || approval.status === StatusApproval.menunggu) {
      throw new DomainException(
        'APPROVAL_REQUIRED',
        'Tindakan ini memerlukan approval yang disetujui oleh Pemilik',
      );
    }

    if (approval.executedAt !== null) {
      throw new DomainException(
        'STATE_CONFLICT',
        'Approval sudah digunakan sebelumnya',
      );
    }

    if (
      approval.status === StatusApproval.kedaluwarsa ||
      approval.berlakuSampai <= new Date()
    ) {
      await this.expireApprovalAndResetTarget(approval);
      throw new DomainException(
        'APPROVAL_EXPIRED',
        'Approval sudah kedaluwarsa',
      );
    }

    if (
      approval.status !== StatusApproval.disetujui ||
      approval.pemutus?.peran !== PeranPengguna.pemilik
    ) {
      throw new DomainException(
        'APPROVAL_REQUIRED',
        'Approval belum disetujui oleh Pemilik',
      );
    }

    const currentHash = hashCanonical(currentPayload);
    if (currentHash !== approval.payloadHash) {
      await this.expireApprovalAndResetTarget(approval);
      throw new DomainException(
        'APPROVAL_HASH_MISMATCH',
        'Data target berubah setelah disetujui; approval dibatalkan dan harus diajukan ulang',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.approval.update({
        where: { id: approval.id },
        data: {
          executedAt: new Date(),
          version: { increment: 1 },
        },
      });
      return executeInTx(tx);
    });
  }

  async sweepExpiredApprovals(): Promise<number> {
    const overdue = await this.prisma.approval.findMany({
      where: {
        status: StatusApproval.menunggu,
        berlakuSampai: { lte: new Date() },
      },
    });

    for (const app of overdue) {
      await this.expireApprovalAndResetTarget(app);
    }

    return overdue.length;
  }

  private async expireApprovalAndResetTarget(approval: {
    id: string;
    targetTipe: string;
    targetId: string;
  }) {
    await this.prisma.$transaction(async (tx) => {
      await tx.approval.update({
        where: { id: approval.id },
        data: {
          status: StatusApproval.kedaluwarsa,
          version: { increment: 1 },
        },
      });
      await this.syncTargetStatusOnDecision(
        tx,
        approval.targetTipe as ApprovalTargetTipe,
        approval.targetId,
        'revisi',
      );
    });
  }

  private async syncTargetStatusOnDecision(
    tx: Prisma.TransactionClient,
    targetTipe: ApprovalTargetTipe,
    targetId: string,
    putusan: 'setujui' | 'tolak' | 'revisi',
  ) {
    if (targetTipe === 'pesanan') {
      const status =
        putusan === 'setujui'
          ? StatusPesanan.disetujui
          : putusan === 'tolak'
            ? StatusPesanan.ditolak
            : StatusPesanan.draft;
      await tx.pesanan.update({
        where: { id: targetId },
        data: { status, version: { increment: 1 } },
      });
    } else if (targetTipe === 'permintaan_ubah_harga') {
      const status =
        putusan === 'setujui'
          ? StatusPermintaanUbahHarga.disetujui
          : putusan === 'tolak'
            ? StatusPermintaanUbahHarga.ditolak
            : StatusPermintaanUbahHarga.draft;
      await tx.permintaanUbahHarga.update({
        where: { id: targetId },
        data: { status, version: { increment: 1 } },
      });
    } else if (targetTipe === 'konten_menu') {
      const status =
        putusan === 'setujui'
          ? StatusKontenMenu.disetujui
          : StatusKontenMenu.draft;
      await tx.kontenMenu.update({
        where: { id: targetId },
        data: { status, version: { increment: 1 } },
      });
    }
  }
}
