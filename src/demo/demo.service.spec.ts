import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthenticatedUser } from '../auth/types/auth.types.js';
import { PeranPengguna } from '../generated/prisma/enums.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { DemoService } from './demo.service.js';

function createMockUser(overrides: Partial<AuthenticatedUser> = {}): AuthenticatedUser {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    warungId: '11111111-1111-4000-8000-000000000001',
    nama: 'Pemilik Demo',
    email: 'pemilik@siamu.id',
    peran: PeranPengguna.pemilik,
    ...overrides,
  };
}

function createTxMock() {
  let seq = 1;
  const nextId = () => `00000000-0000-4000-8000-${String(seq++).padStart(12, '0')}`;
  const makeModel = () => ({
    findMany: vi.fn().mockResolvedValue([]),
    deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    create: vi.fn().mockImplementation(async ({ data }: any) => ({
      id: nextId(),
      ...data,
    })),
    createMany: vi.fn().mockResolvedValue({ count: 0 }),
    update: vi.fn().mockResolvedValue({}),
  });

  return {
    evaluasiHarian: makeModel(),
    agentRun: makeModel(),
    menu: makeModel(),
    menuHarian: makeModel(),
    pesanan: makeModel(),
    bahan: makeModel(),
    supplier: makeModel(),
    runEvent: makeModel(),
    toolCallLog: makeModel(),
    sesiPertanyaan: makeModel(),
    jawabanPertanyaan: makeModel(),
    pemantauanHarga: makeModel(),
    saranPenyesuaian: makeModel(),
    evaluasiItem: makeModel(),
    auditLog: makeModel(),
    approval: makeModel(),
    kontenMenu: makeModel(),
    usulanRestock: makeModel(),
    usulanRestockOpsi: makeModel(),
    menuHarianItem: makeModel(),
    permintaanUbahHarga: makeModel(),
    snapshotHpp: makeModel(),
    resepItem: makeModel(),
    pesananItem: makeModel(),
    batchStok: makeModel(),
    mutasiStok: makeModel(),
    hargaSupplier: makeModel(),
    konversiSatuan: makeModel(),
    bahanAlias: makeModel(),
    imporStok: makeModel(),
    warung: makeModel(),
    hariLibur: makeModel(),
  };
}

describe('DemoService', () => {
  const prevResetEnabled = process.env.DEMO_RESET_ENABLED;
  const prevAllowAny = process.env.DEMO_RESET_ALLOW_ANY_WARUNG;

  afterEach(() => {
    if (prevResetEnabled === undefined) delete process.env.DEMO_RESET_ENABLED;
    else process.env.DEMO_RESET_ENABLED = prevResetEnabled;
    if (prevAllowAny === undefined) delete process.env.DEMO_RESET_ALLOW_ANY_WARUNG;
    else process.env.DEMO_RESET_ALLOW_ANY_WARUNG = prevAllowAny;
  });

  it('rejects reset when DEMO_RESET_ENABLED=false', async () => {
    process.env.DEMO_RESET_ENABLED = 'false';
    const service = new DemoService({} as PrismaService);

    await expect(service.resetDemoWarung(createMockUser())).rejects.toMatchObject({
      code: 'DEMO_RESET_DISABLED',
    });
  });

  it('rejects non-demo accounts unless DEMO_RESET_ALLOW_ANY_WARUNG=true', async () => {
    delete process.env.DEMO_RESET_ENABLED;
    delete process.env.DEMO_RESET_ALLOW_ANY_WARUNG;
    const service = new DemoService({} as PrismaService);

    await expect(
      service.resetDemoWarung(createMockUser({ email: 'warung.asli@example.com' })),
    ).rejects.toMatchObject({
      code: 'DEMO_ACCOUNT_REQUIRED',
    });
  });

  it('resets tenant-scoped synthetic data and seeds 6 bahan, 6 batches, 3 menus, 2 suppliers, and 14-day history', async () => {
    delete process.env.DEMO_RESET_ENABLED;
    delete process.env.DEMO_RESET_ALLOW_ANY_WARUNG;

    const tx = createTxMock();
    tx.agentRun.findMany.mockResolvedValue([{ id: 'run-old-1' }]);
    tx.evaluasiHarian.findMany.mockResolvedValue([{ id: 'eval-old-1' }]);
    tx.sesiPertanyaan.findMany.mockResolvedValue([{ id: 'sesi-old-1' }]);

    const prismaMock = {
      $transaction: vi.fn().mockImplementation(async (cb: (client: any) => any) => cb(tx)),
    } as unknown as PrismaService;

    const service = new DemoService(prismaMock);
    const result = await service.resetDemoWarung(createMockUser());

    expect(result.reset).toBe(true);
    expect(result.simulasi).toBe(true);
    expect(result.ringkasan).toEqual({
      bahan: 6,
      batchStok: 6,
      menu: 3,
      supplier: 2,
      riwayatEvaluasiHari: 14,
    });
    expect(tx.runEvent.deleteMany).toHaveBeenCalledWith({
      where: { runId: { in: ['run-old-1'] } },
    });
    expect(tx.jawabanPertanyaan.deleteMany).toHaveBeenCalledWith({
      where: { sesiId: { in: ['sesi-old-1'] } },
    });
    expect(tx.bahan.create).toHaveBeenCalledTimes(6);
    expect(tx.batchStok.create).toHaveBeenCalledTimes(6);
    expect(tx.menu.create).toHaveBeenCalledTimes(3);
    expect(tx.supplier.create).toHaveBeenCalledTimes(2);
    expect(tx.evaluasiHarian.create).toHaveBeenCalledTimes(14);
  });
});
