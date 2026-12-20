import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hashCanonical } from '../common/utils/math.util.js';
import { PeranPengguna, StatusApproval } from '../generated/prisma/enums.js';
import { DEFAULT_SETTINGS, PengaturanService } from '../pengaturan/pengaturan.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ApprovalService } from './approval.service.js';

describe('ApprovalService (BL-10, BL-11, BL-12, BL-13)', () => {
  let service: ApprovalService;
  let prisma: {
    approval: {
      findFirst: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    pesanan: { update: ReturnType<typeof vi.fn> };
    outbox: { create: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let pengaturan: { get: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    prisma = {
      approval: {
        findFirst: vi.fn(),
        findMany: vi.fn(),
        findUnique: vi.fn(),
        update: vi.fn().mockResolvedValue({}),
      },
      pesanan: { update: vi.fn().mockResolvedValue({}) },
      outbox: { create: vi.fn().mockResolvedValue({}) },
      $transaction: vi.fn(async (cb: (tx: typeof prisma) => unknown) => cb(prisma)),
    };
    pengaturan = {
      get: vi.fn(async (key: keyof typeof DEFAULT_SETTINGS) => DEFAULT_SETTINGS[key]),
    };
    service = new ApprovalService(
      prisma as unknown as PrismaService,
      pengaturan as unknown as PengaturanService,
    );
  });

  it('BL-10: throws APPROVAL_REQUIRED (403) when no approved approval exists', async () => {
    prisma.approval.findFirst.mockResolvedValue(null);

    await expect(
      service.assertValidAndExecute('pesanan', 'po-1', { total: 100 }, async () => 'ok'),
    ).rejects.toMatchObject({ code: 'APPROVAL_REQUIRED' });
  });

  it('BL-11: invalidates approval and resets PO to draft on APPROVAL_HASH_MISMATCH (409)', async () => {
    const approvedPayload = { total: 100, qty: 2 };
    prisma.approval.findFirst.mockResolvedValue({
      id: 'app-1',
      targetTipe: 'pesanan',
      targetId: 'po-1',
      status: StatusApproval.disetujui,
      payloadHash: hashCanonical(approvedPayload),
      berlakuSampai: new Date(Date.now() + 60_000),
      executedAt: null,
      pemutus: { peran: PeranPengguna.pemilik },
    });

    await expect(
      service.assertValidAndExecute(
        'pesanan',
        'po-1',
        { total: 150, qty: 3 },
        async () => 'sent',
      ),
    ).rejects.toMatchObject({ code: 'APPROVAL_HASH_MISMATCH' });

    expect(prisma.approval.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'app-1' },
        data: expect.objectContaining({ status: StatusApproval.kedaluwarsa }),
      }),
    );
    expect(prisma.pesanan.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'po-1' },
        data: expect.objectContaining({ status: 'draft' }),
      }),
    );
  });

  it('BL-12: throws FORBIDDEN_ROLE (403) when agent attempts to decide approval', async () => {
    await expect(
      service.decide(
        'app-1',
        { putusan: 'setujui' },
        { id: 'agent-1', role: PeranPengguna.agen },
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE' });
  });

  it('BL-13: sweepExpiredApprovals marks overdue approvals kedaluwarsa and returns target to draft', async () => {
    prisma.approval.findMany.mockResolvedValue([
      { id: 'app-exp', targetTipe: 'pesanan', targetId: 'po-exp' },
    ]);

    const count = await service.sweepExpiredApprovals();

    expect(count).toBe(1);
    expect(prisma.approval.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'app-exp' },
        data: expect.objectContaining({ status: StatusApproval.kedaluwarsa }),
      }),
    );
    expect(prisma.pesanan.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'po-exp' },
        data: expect.objectContaining({ status: 'draft' }),
      }),
    );
  });
});
