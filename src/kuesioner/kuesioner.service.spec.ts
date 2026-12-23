import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PeranPengguna, SatuanDasar, StatusSesiPertanyaan } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PertanyaanItem } from './kuesioner.schemas.js';
import { KuesionerService } from './kuesioner.service.js';

describe('KuesionerService (FR-PTN-01..12)', () => {
  let service: KuesionerService;
  let prisma: {
    menu: {
      findMany: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    resepItem: {
      findMany: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
      upsert: ReturnType<typeof vi.fn>;
    };
    bahan: {
      findMany: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
    };
    sesiPertanyaan: {
      create: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    jawabanPertanyaan: { upsert: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    prisma = {
      menu: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn().mockResolvedValue(null),
        findUnique: vi.fn(),
        update: vi.fn().mockResolvedValue({}),
      },
      resepItem: {
        findMany: vi.fn().mockResolvedValue([]),
        findUnique: vi.fn().mockResolvedValue(null),
        upsert: vi.fn().mockResolvedValue({}),
      },
      bahan: {
        findMany: vi.fn().mockResolvedValue([]),
        findUnique: vi.fn(),
      },
      sesiPertanyaan: {
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'sesi-1',
          ...data,
        })),
        findUnique: vi.fn(),
        update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'sesi-1',
          ...data,
        })),
      },
      jawabanPertanyaan: { upsert: vi.fn().mockResolvedValue({}) },
      $transaction: vi.fn(async (cb: (tx: typeof prisma) => unknown) => cb(prisma)),
    };
    service = new KuesionerService(prisma as unknown as PrismaService);
  });

  it('EV-J: rejects HTML tags, unknown codes, and >5 questions', () => {
    const htmlQ: PertanyaanItem = {
      id: 'q1',
      kode: 'CATATAN',
      tipe: 'TEKS_PENDEK',
      teks: '<script>alert(1)</script>',
      alasan: 'test',
      wajib: false,
      peran: 'SEMUA',
    };
    expect(() => service.validateQuestions([htmlQ])).toThrow();

    const unknownCodeQ = {
      ...htmlQ,
      teks: 'Normal?',
      kode: 'KODE_KARANGAN',
    } as unknown as PertanyaanItem;
    expect(() => service.validateQuestions([unknownCodeQ])).toThrow();

    const sixQs = Array.from({ length: 6 }, (_, i) => ({
      ...htmlQ,
      id: `q${i}`,
      teks: `Catatan ${i}?`,
    }));
    expect(() => service.validateQuestions(sixQs)).toThrow();
  });

  it('EV-K / FR-PTN-11: blocks staf from PEMILIK-only session/questions with FORBIDDEN_ROLE', async () => {
    prisma.sesiPertanyaan.findUnique.mockResolvedValue({
      id: 'sesi-1',
      status: StatusSesiPertanyaan.DIAJUKAN,
      kedaluwarsaPada: new Date(Date.now() + 60_000),
      pertanyaanJson: [
        {
          id: 'q1',
          kode: 'TARGET_PORSI',
          tipe: 'ANGKA',
          teks: 'Target porsi?',
          alasan: 'Pra-produksi',
          wajib: true,
          peran: 'PEMILIK',
          resepId: 'm-1',
          angka: { min: 1, maks: 500, langkah: 1 },
        },
      ],
    });

    await expect(
      service.getSession('sesi-1', PeranPengguna.staf),
    ).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE' });

    await expect(
      service.submitPreProductionAnswers(
        'sesi-1',
        { jawaban: [{ pertanyaanId: 'q1', nilai: 20 }] },
        { id: 'staf-1', role: PeranPengguna.staf },
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE' });
  });

  it('FR-PTN-12: creates pre-production session and applies TARGET_PORSI & TAKARAN_BAHAN diffs on save', async () => {
    prisma.menu.findMany.mockResolvedValue([
      { id: 'm-1', nama: 'Ayam Geprek', jumlahPorsiResep: 10, targetPorsiBerikut: null },
    ]);
    prisma.resepItem.findMany.mockResolvedValue([]);
    prisma.bahan.findMany.mockResolvedValue([
      { id: 'b-new', nama: 'Kemangi', satuanDasar: SatuanDasar.gram },
    ]);

    const sesi = await service.createPreProductionSessionForImpor('imp-1', ['b-new']);
    expect(sesi).not.toBeNull();
    const qs = sesi!.pertanyaanJson as unknown as PertanyaanItem[];
    expect(qs.some((q) => q.kode === 'TARGET_PORSI')).toBe(true);
    expect(qs.some((q) => q.kode === 'TAKARAN_BAHAN')).toBe(true);

    prisma.sesiPertanyaan.findUnique.mockResolvedValue({
      ...sesi,
      kedaluwarsaPada: new Date(Date.now() + 60_000),
    });
    prisma.menu.findUnique.mockResolvedValue({
      id: 'm-1',
      targetPorsiBerikut: null,
    });
    prisma.bahan.findUnique.mockResolvedValue({
      id: 'b-new',
      satuanDasar: SatuanDasar.gram,
    });

    const targetQ = qs.find((q) => q.kode === 'TARGET_PORSI')!;
    const takaranQ = qs.find((q) => q.kode === 'TAKARAN_BAHAN')!;

    const result = await service.submitPreProductionAnswers(
      'sesi-1',
      {
        jawaban: [
          { pertanyaanId: targetQ.id, nilai: 25 },
          { pertanyaanId: takaranQ.id, nilai: 150 },
        ],
      },
      { id: 'owner-1', role: PeranPengguna.pemilik },
    );

    expect(result.diffs).toEqual([
      { kode: 'TARGET_PORSI', menuId: 'm-1', nilaiLama: null, nilaiBaru: 25 },
      { kode: 'TAKARAN_BAHAN', menuId: 'm-1', bahanId: 'b-new', nilaiLama: null, nilaiBaru: 150 },
    ]);
    expect(prisma.menu.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'm-1' },
        data: expect.objectContaining({ targetPorsiBerikut: 25 }),
      }),
    );
    expect(prisma.resepItem.upsert).toHaveBeenCalled();
  });
});
