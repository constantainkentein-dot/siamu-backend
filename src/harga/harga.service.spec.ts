import { describe, expect, it, vi } from 'vitest';
import { ApprovalService } from '../approval/approval.service.js';
import {
  JenisApproval,
  PeranPengguna,
  StatusApproval,
  StatusPermintaanUbahHarga,
} from '../generated/prisma/enums.js';
import { HppService } from '../hpp/hpp.service.js';
import { DEFAULT_SETTINGS, PengaturanService } from '../pengaturan/pengaturan.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { HargaService } from './harga.service.js';

describe('HargaService & Approval warungId multi-tenant scoping', () => {
  const WARUNG_ID = '29a9016f-f126-4636-b954-b0b52f10e387';
  const OTHER_WARUNG_ID = '99999999-9999-4999-8999-999999999999';

  it('persists warungId on ubah_harga approval so it appears in GET /approval and dashboard.approval.menungguList', async () => {
    const reqRecord = {
      id: '42b76cb9-2f40-4000-8000-000000000001',
      menuId: '38492c6b-d6c4-438f-8440-5fcd6060eeb3',
      hargaLama: 17000,
      hargaBaru: 17500,
      status: StatusPermintaanUbahHarga.draft,
      menu: { warungId: WARUNG_ID },
    };

    const createdApprovals: Array<Record<string, unknown>> = [];
    const prismaMock = {
      permintaanUbahHarga: {
        findUnique: vi.fn().mockResolvedValue(reqRecord),
        update: vi.fn().mockResolvedValue({
          ...reqRecord,
          status: StatusPermintaanUbahHarga.menunggu_approval,
          version: 2,
        }),
      },
      approval: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockImplementation(async ({ data }: any) => {
          const row = { id: 'app-harga-1', ...data };
          createdApprovals.push(row);
          return row;
        }),
      },
      $transaction: vi.fn(async (cb: (tx: any) => unknown) => cb(prismaMock)),
    };

    const pengaturanMock = {
      get: vi.fn(async (key: keyof typeof DEFAULT_SETTINGS) => DEFAULT_SETTINGS[key]),
    };

    const approvalService = new ApprovalService(
      prismaMock as unknown as PrismaService,
      pengaturanMock as unknown as PengaturanService,
    );
    const hargaService = new HargaService(
      prismaMock as unknown as PrismaService,
      pengaturanMock as unknown as PengaturanService,
      approvalService,
      {} as unknown as HppService,
    );

    const res = await hargaService.ajukanApproval(reqRecord.id, WARUNG_ID);

    expect(res.approval.warungId).toBe(WARUNG_ID);
    expect(res.approval.jenis).toBe(JenisApproval.ubah_harga);
    expect(res.approval.status).toBe(StatusApproval.menunggu);
    expect(createdApprovals[0].warungId).toBe(WARUNG_ID);
  });

  it('auto-resolves warungId inside ApprovalService.requestApprovalInTx when caller omits warungId', async () => {
    const txMock = {
      approval: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockImplementation(async ({ data }: any) => ({
          id: 'app-auto-1',
          ...data,
        })),
      },
      permintaanUbahHarga: {
        findUnique: vi.fn().mockResolvedValue({
          menu: { warungId: WARUNG_ID },
        }),
      },
    };
    const pengaturanMock = {
      get: vi.fn(async (key: keyof typeof DEFAULT_SETTINGS) => DEFAULT_SETTINGS[key]),
    };

    const approvalService = new ApprovalService(
      txMock as unknown as PrismaService,
      pengaturanMock as unknown as PengaturanService,
    );

    const approval = await approvalService.requestApprovalInTx(txMock as any, {
      jenis: JenisApproval.ubah_harga,
      targetTipe: 'permintaan_ubah_harga',
      targetId: '42b76cb9-2f40-4000-8000-000000000001',
      payload: { hargaLama: 17000, hargaBaru: 17500 },
    });

    expect(approval.warungId).toBe(WARUNG_ID);
  });

  it('rejects cross-tenant ajukanApproval on another warung menu', async () => {
    const prismaMock = {
      permintaanUbahHarga: {
        findUnique: vi.fn().mockResolvedValue({
          id: '42b76cb9-2f40-4000-8000-000000000002',
          menuId: '38492c6b-d6c4-438f-8440-5fcd6060eeb3',
          hargaLama: 17000,
          hargaBaru: 17500,
          status: StatusPermintaanUbahHarga.draft,
          menu: { warungId: OTHER_WARUNG_ID },
        }),
      },
    };

    const hargaService = new HargaService(
      prismaMock as unknown as PrismaService,
      {} as unknown as PengaturanService,
      {} as unknown as ApprovalService,
      {} as unknown as HppService,
    );

    await expect(
      hargaService.ajukanApproval(
        '42b76cb9-2f40-4000-8000-000000000002',
        WARUNG_ID,
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE' });

    await expect(
      hargaService.createRequest(
        { menuId: '38492c6b-d6c4-438f-8440-5fcd6060eeb3', hargaBaru: 18000 },
        PeranPengguna.pemilik,
        WARUNG_ID,
      ),
    ).rejects.toThrow();
  });
});
