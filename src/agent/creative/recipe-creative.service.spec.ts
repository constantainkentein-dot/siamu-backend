import { MastraLanguageModelV2Mock } from '@mastra/core/test-utils/llm-mock';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PeranPengguna } from '../../generated/prisma/enums.js';
import { RecipeCreativeService } from './recipe-creative.service.js';

const USER = {
  id: '00000000-0000-4000-8000-000000000001',
  nama: 'Pemilik Warung',
  email: 'pemilik@warung.test',
  peran: PeranPengguna.pemilik,
  warungId: '00000000-0000-4000-8000-000000000010',
};

const AYAM_ID = '11111111-1111-4111-8111-111111111111';
const CABAI_ID = '22222222-2222-4222-8222-222222222222';
const MENU_ID = '33333333-3333-4333-8333-333333333333';

function makeDeps(overrides?: { updateMenuSpy?: ReturnType<typeof vi.fn> }) {
  const prisma = {
    bahan: {
      findMany: vi.fn(async () => [
        {
          id: AYAM_ID,
          nama: 'Ayam Fillet',
          kategori: 'Protein',
          satuanDasar: 'gram',
          batches: [
            {
              qtySisa: 2000,
              hargaPerSatuanDasar: 45, // Rp 45 / gram
              tglKedaluwarsa: new Date(Date.now() + 24 * 60 * 60 * 1000),
              tglMasuk: new Date(),
            },
          ],
          hargaSuppliers: [],
        },
        {
          id: CABAI_ID,
          nama: 'Cabai Merah',
          kategori: 'Bumbu',
          satuanDasar: 'gram',
          batches: [
            {
              qtySisa: 500,
              hargaPerSatuanDasar: 60, // Rp 60 / gram
              tglKedaluwarsa: null,
              tglMasuk: new Date(),
            },
          ],
          hargaSuppliers: [],
        },
      ]),
    },
    menu: {
      findUnique: vi.fn(async () => ({
        id: MENU_ID,
        warungId: USER.warungId,
        nama: 'Ayam Penyet Sambal',
        kategori: 'Lauk Utama',
        jumlahPorsiResep: 10,
        resepItems: [
          {
            bahanId: AYAM_ID,
            qty: 1000,
            satuanDasar: 'gram',
            bahan: { nama: 'Ayam Fillet' },
          },
          {
            bahanId: CABAI_ID,
            qty: 200,
            satuanDasar: 'gram',
            bahan: { nama: 'Cabai Merah' },
          },
        ],
      })),
      update:
        overrides?.updateMenuSpy ??
        vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: MENU_ID,
          nama: 'Ayam Penyet Sambal',
          deskripsi: data.deskripsi,
          estimasiMenit: data.estimasiMenit,
          langkahMasak: data.langkahMasak,
          version: 2,
        })),
    },
  };

  const pengaturan = {
    get: vi.fn(async (key: string) => {
      if (key === 'target_margin_pct') return 30;
      if (key === 'step_harga_rp') return 500;
      if (key === 'ambang_kedaluwarsa_hari') return 2;
      return 0;
    }),
  };

  const costGuard = {
    assertWithinRateLimit: vi.fn(async () => undefined),
    isKillSwitchEnabled: vi.fn(async () => false),
  };

  return { prisma, pengaturan, costGuard };
}

describe('RecipeCreativeService', () => {
  const prevDemoMode = process.env.DEMO_MODE;

  afterEach(() => {
    if (prevDemoMode === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = prevDemoMode;
  });

  it('filters hallucinated bahanId and calculates HPP & suggested price deterministically from DB', async () => {
    delete process.env.DEMO_MODE;
    const { prisma, pengaturan, costGuard } = makeDeps();
    const service = new RecipeCreativeService(
      prisma as never,
      pengaturan as never,
      costGuard as never,
    );

    const FAKE_BAHAN_ID = '99999999-9999-4999-8999-999999999999';
    const mockModel = new MastraLanguageModelV2Mock({
      provider: 'google',
      modelId: 'gemini-2.5-flash',
      doGenerate: async () => ({
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              namaMenu: 'Ayam Tumis Cabai Pedas',
              kategori: 'Lauk Harian',
              deskripsi: 'Tumisan ayam pedas gurih siap saji untuk etalase warung.',
              jumlahPorsiResep: 10,
              estimasiMenit: 30,
              bahanResep: [
                { bahanId: AYAM_ID, qty: 1000, catatanTakaran: 'Potong dadu' },
                { bahanId: FAKE_BAHAN_ID, qty: 999, catatanTakaran: 'Halusinasi LLM' },
              ],
              bumbuTambahan: ['Garam secukupnya', 'Bawang putih'],
              langkahMasak: [
                {
                  langkahKe: 1,
                  judul: 'Persiapan bahan',
                  instruksi: 'Cuci bersih ayam dan potong dadu seragam.',
                  durasiMenit: 10,
                },
                {
                  langkahKe: 2,
                  judul: 'Masak hingga matang',
                  instruksi: 'Tumis bumbu lalu masukkan ayam hingga matang meresap.',
                  durasiMenit: 20,
                },
              ],
            }),
          },
        ],
        finishReason: 'stop',
        usage: { inputTokens: 100, outputTokens: 200, totalTokens: 300 },
        warnings: [],
        request: {},
        response: { headers: {} },
        stream: new ReadableStream(),
      }),
    });

    const result = await service.generateRecipeDraft(
      {
        tema: 'Tumis pedas cepat',
        jumlahPorsiResep: 10,
        targetMarginPct: 30,
      },
      USER,
      mockModel,
    );

    expect(result.simulasi).toBe(false);
    expect(result.draft.namaMenu).toBe('Ayam Tumis Cabai Pedas');
    // Only real AYAM_ID remains; FAKE_BAHAN_ID stripped
    expect(result.draft.bahanResep).toHaveLength(1);
    expect(result.draft.bahanResep[0].bahanId).toBe(AYAM_ID);
    // Deterministic HPP: 1000g * Rp 45 = Rp 45,000 total / 10 porsi = Rp 4,500 per porsi
    expect(result.draft.estimasiHppTotalRp).toBe(45000);
    expect(result.draft.estimasiHppPerPorsiRp).toBe(4500);
    // 4500 / (1 - 0.30) = 6428.57 -> ceilToStep(500) = 6500
    expect(result.draft.saranHargaJualRp).toBe(6500);
    expect(result.draft.langkahMasak).toHaveLength(2);
  });

  it('persists deterministic cooking steps for an existing menu in DEMO_MODE', async () => {
    process.env.DEMO_MODE = 'true';
    const updateMenuSpy = vi.fn(
      async ({ data }: { data: Record<string, unknown> }) => ({
        id: MENU_ID,
        nama: 'Ayam Penyet Sambal',
        deskripsi: data.deskripsi,
        estimasiMenit: data.estimasiMenit,
        langkahMasak: data.langkahMasak,
        version: 2,
      }),
    );
    const { prisma, pengaturan, costGuard } = makeDeps({ updateMenuSpy });
    const service = new RecipeCreativeService(
      prisma as never,
      pengaturan as never,
      costGuard as never,
    );

    const res = await service.generateCookingStepsForMenu(
      MENU_ID,
      {},
      USER,
    );

    expect(res.simulasi).toBe(true);
    expect(res.model).toBe('demo-replay');
    expect(res.langkahMasak.length).toBeGreaterThanOrEqual(4);
    expect(res.langkahMasak[0].langkahKe).toBe(1);
    expect(updateMenuSpy).toHaveBeenCalledTimes(1);
  });
});
