import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hashCanonical } from '../common/utils/math.util.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from './audit.service.js';

describe('AuditService (FR-AUD-01..04)', () => {
  let service: AuditService;
  let storedRows: Array<{
    id: string;
    seq: number;
    warungId: string | null;
    actorType: string;
    actorId: string | null;
    runId: string | null;
    aksi: string;
    entitas: string;
    entitasId: string | null;
    detail: unknown;
    hashSebelumnya: string;
    hash: string;
    dibuatPada: Date;
  }>;

  beforeEach(() => {
    storedRows = [];
    const prisma = {
      auditLog: {
        findFirst: vi.fn(async () =>
          storedRows.length > 0 ? storedRows[storedRows.length - 1] : null,
        ),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const row = {
            id: `audit-${storedRows.length + 1}`,
            seq: storedRows.length + 1,
            warungId: (data.warungId as string | null) ?? null,
            actorType: data.actorType as string,
            actorId: (data.actorId as string | null) ?? null,
            runId: (data.runId as string | null) ?? null,
            aksi: data.aksi as string,
            entitas: data.entitas as string,
            entitasId: (data.entitasId as string | null) ?? null,
            detail: data.detail,
            hashSebelumnya: data.hashSebelumnya as string,
            hash: data.hash as string,
            dibuatPada: data.dibuatPada as Date,
          };
          storedRows.push(row);
          return row;
        }),
        findMany: vi.fn(async () => [...storedRows]),
      },
    };
    service = new AuditService(prisma as unknown as PrismaService);
  });

  it('chains SHA-256 hashes from GENESIS and verifies chain integrity', async () => {
    const first = await service.append({
      actorType: 'user',
      actorId: 'u-1',
      aksi: 'stok.dikonfirmasi',
      entitas: 'impor_stok',
      entitasId: 'imp-1',
      detail: { count: 3 },
    });

    const second = await service.append({
      actorType: 'user',
      actorId: 'u-1',
      aksi: 'approval.diputuskan',
      entitas: 'approval',
      entitasId: 'app-1',
      detail: { putusan: 'setujui' },
    });

    expect(first.hashSebelumnya).toBe('GENESIS');
    expect(second.hashSebelumnya).toBe(first.hash);

    const check = await service.verifyChain();
    expect(check).toEqual({ valid: true, totalChecked: 2, brokenAtSeq: null });
  });

  it('detects tampering in audit_log chain', async () => {
    await service.append({
      actorType: 'user',
      aksi: 'stok.dikonfirmasi',
      entitas: 'impor_stok',
      detail: { ok: true },
    });
    await service.append({
      actorType: 'user',
      aksi: 'harga.diterapkan',
      entitas: 'menu',
      detail: { harga: 15000 },
    });

    // Tamper with row 1 detail
    storedRows[0].detail = { ok: false };
    // Recompute check
    const check = await service.verifyChain();
    expect(check.valid).toBe(false);
    expect(check.brokenAtSeq).toBe(1);
    expect(hashCanonical({ a: 1 })).toBeTruthy();
  });

  it('acquires pg_advisory_xact_lock inside a transaction when appending audit logs', async () => {
    const execRaw = vi.fn().mockResolvedValue(1);
    const tx = {
      $executeRaw: execRaw,
      auditLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'audit-lock-1',
          seq: 1,
          ...data,
        })),
      },
    };
    const prismaWithTx = {
      $transaction: vi.fn(async (cb: (client: typeof tx) => unknown) => cb(tx)),
      auditLog: tx.auditLog,
    };
    const lockedService = new AuditService(prismaWithTx as unknown as PrismaService);

    const row = await lockedService.append({
      actorType: 'user',
      actorId: 'u-1',
      aksi: 'approval.diputuskan',
      entitas: 'approval',
      entitasId: 'app-1',
    });

    expect(prismaWithTx.$transaction).toHaveBeenCalledTimes(1);
    expect(execRaw).toHaveBeenCalledTimes(1);
    expect(row.hashSebelumnya).toBe('GENESIS');
  });
});
