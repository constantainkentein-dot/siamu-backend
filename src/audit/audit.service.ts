import { Injectable } from '@nestjs/common';
import { hashCanonical } from '../common/utils/math.util.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface AppendAuditParams {
  warungId?: string | null;
  actorType: 'user' | 'agent' | 'system';
  actorId?: string | null;
  runId?: string | null;
  aksi: string;
  entitas: string;
  entitasId?: string | null;
  detail?: unknown;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async append(params: AppendAuditParams, tx?: Prisma.TransactionClient) {
    if (!tx && typeof this.prisma.$transaction === 'function') {
      return this.prisma.$transaction((innerTx) =>
        this.appendInTx(params, innerTx),
      );
    }
    return this.appendInTx(params, tx ?? this.prisma);
  }

  private async appendInTx(
    params: AppendAuditParams,
    db: Prisma.TransactionClient | PrismaService,
  ) {
    // Serialize hash-chain head reads/writes across concurrent transactions to prevent hash_sebelumnya forks.
    if (typeof db.$executeRaw === 'function') {
      await db.$executeRaw`SELECT pg_advisory_xact_lock(734291001)`;
    }

    const prev = await db.auditLog.findFirst({
      orderBy: { seq: 'desc' },
      select: { hash: true },
    });

    const hashSebelumnya = prev?.hash ?? 'GENESIS';
    const dibuatPada = new Date();
    const detailJson = (
      params.detail === undefined
        ? {}
        : JSON.parse(JSON.stringify(params.detail))
    ) as Prisma.InputJsonValue;

    const hash = hashCanonical({
      warungId: params.warungId ?? null,
      actorType: params.actorType,
      actorId: params.actorId ?? null,
      runId: params.runId ?? null,
      aksi: params.aksi,
      entitas: params.entitas,
      entitasId: params.entitasId ?? null,
      detail: detailJson,
      hashSebelumnya,
      dibuatPada: dibuatPada.toISOString(),
    });

    return db.auditLog.create({
      data: {
        warungId: params.warungId ?? null,
        actorType: params.actorType,
        actorId: params.actorId ?? null,
        runId: params.runId ?? null,
        aksi: params.aksi,
        entitas: params.entitas,
        entitasId: params.entitasId ?? null,
        detail: detailJson,
        hashSebelumnya,
        hash,
        dibuatPada,
      },
    });
  }

  list(params: {
    limit?: number;
    cursor?: string;
    aksi?: string;
    entitas?: string;
    warungId?: string | null;
  }) {
    const take = Math.min(params.limit ?? 50, 100);
    return this.prisma.auditLog.findMany({
      take,
      ...(params.cursor ? { skip: 1, cursor: { id: params.cursor } } : {}),
      where: {
        ...(params.warungId ? { warungId: params.warungId } : {}),
        ...(params.aksi ? { aksi: params.aksi } : {}),
        ...(params.entitas ? { entitas: params.entitas } : {}),
      },
      orderBy: { seq: 'desc' },
    });
  }

  async verifyChain() {
    const rows = await this.prisma.auditLog.findMany({
      orderBy: { seq: 'asc' },
    });

    let expectedPrev = 'GENESIS';
    for (const row of rows) {
      if (row.hashSebelumnya !== expectedPrev) {
        return {
          valid: false,
          totalChecked: rows.length,
          brokenAtSeq: row.seq,
          reason: 'hash_sebelumnya mismatch',
        };
      }

      const recomputed = hashCanonical({
        warungId: row.warungId ?? null,
        actorType: row.actorType,
        actorId: row.actorId ?? null,
        runId: row.runId ?? null,
        aksi: row.aksi,
        entitas: row.entitas,
        entitasId: row.entitasId ?? null,
        detail: row.detail,
        hashSebelumnya: row.hashSebelumnya,
        dibuatPada: row.dibuatPada.toISOString(),
      });

      if (row.hash !== recomputed) {
        return {
          valid: false,
          totalChecked: rows.length,
          brokenAtSeq: row.seq,
          reason: 'hash mismatch',
        };
      }

      expectedPrev = row.hash;
    }

    return {
      valid: true,
      totalChecked: rows.length,
      brokenAtSeq: null,
    };
  }
}
