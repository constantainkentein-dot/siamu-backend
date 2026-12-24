import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PeranPengguna } from '../../generated/prisma/enums.js';
import { StorageService } from '../../storage/storage.service.js';
import {
  buildDeterministicPlaceholderPng,
  MenuImageService,
} from './menu-image.service.js';

const USER = {
  id: '00000000-0000-4000-8000-000000000001',
  nama: 'Pemilik Warung',
  email: 'pemilik@warung.test',
  peran: PeranPengguna.pemilik,
  warungId: '00000000-0000-4000-8000-000000000010',
};

const MENU_ID = '33333333-3333-4333-8333-333333333333';

describe('MenuImageService', () => {
  const prevUploadDir = process.env.UPLOAD_DIR;
  const prevDemoMode = process.env.DEMO_MODE;
  const prevGoogleKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  const prevGeminiKey = process.env.GEMINI_API_KEY;
  const prevFetch = globalThis.fetch;

  afterEach(() => {
    if (prevUploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = prevUploadDir;
    if (prevDemoMode === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = prevDemoMode;
    if (prevGoogleKey === undefined) delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    else process.env.GOOGLE_GENERATIVE_AI_API_KEY = prevGoogleKey;
    if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGeminiKey;
    globalThis.fetch = prevFetch;
  });

  function makeDeps() {
    const state = {
      fotoUrl: null as string | null,
      fotoStatus: null as string | null,
      version: 1,
    };

    const prisma = {
      menu: {
        findUnique: vi.fn(async () => ({
          id: MENU_ID,
          warungId: USER.warungId,
          nama: 'Nasi Goreng Kampung',
          kategori: 'Makanan Utama',
          deskripsi: 'Nasi goreng gurih dengan telur dan acar segar.',
          fotoUrl: state.fotoUrl,
          resepItems: [{ bahan: { nama: 'Beras' } }, { bahan: { nama: 'Telur' } }],
        })),
        update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          if ('fotoUrl' in data) state.fotoUrl = data.fotoUrl as string | null;
          if ('fotoStatus' in data) state.fotoStatus = data.fotoStatus as string | null;
          state.version += 1;
          return { id: MENU_ID, ...state };
        }),
      },
    };

    const costGuard = {
      assertWithinRateLimit: vi.fn(async () => undefined),
      isKillSwitchEnabled: vi.fn(async () => false),
    };

    return { prisma, costGuard, state };
  }

  it('builds valid PNG placeholder bytes and persists sync photo in DEMO_MODE', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'siamu-img-gen-'));
    process.env.UPLOAD_DIR = tmpDir;
    process.env.DEMO_MODE = 'true';

    try {
      const storage = new StorageService();
      const { prisma, costGuard, state } = makeDeps();
      const service = new MenuImageService(
        prisma as never,
        storage,
        costGuard as never,
      );

      const png = buildDeterministicPlaceholderPng('Nasi Goreng');
      expect(png.subarray(0, 8)).toEqual(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );

      const res = await service.generateMenuPhoto(
        MENU_ID,
        { gayaFoto: 'warung_modern', async: false },
        USER,
      );

      expect(res.async).toBe(false);
      expect(res.simulasi).toBe(true);
      expect(res.fotoStatus).toBe('selesai');
      expect(res.fotoUrl).toMatch(/^\/api\/v1\/storage\/menu\/\d{4}-\d{2}-\d{2}\/.+\.png$/);
      expect(state.fotoStatus).toBe('selesai');
      expect(state.fotoUrl).toBe(res.fotoUrl);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('handles Gemini inlineData response in async mode (diproses -> selesai)', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'siamu-img-async-'));
    process.env.UPLOAD_DIR = tmpDir;
    delete process.env.DEMO_MODE;
    process.env.GEMINI_API_KEY = 'test-google-key';

    const fakePng = buildDeterministicPlaceholderPng('GeminiOutput');
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    inlineData: {
                      mimeType: 'image/png',
                      data: fakePng.toString('base64'),
                    },
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    ) as typeof fetch;

    try {
      const storage = new StorageService();
      const { prisma, costGuard, state } = makeDeps();
      const service = new MenuImageService(
        prisma as never,
        storage,
        costGuard as never,
      );

      const res = await service.generateMenuPhoto(
        MENU_ID,
        { gayaFoto: 'studio_cerah', async: true },
        USER,
      );

      expect(res.async).toBe(true);
      expect(res.fotoStatus).toBe('diproses');

      // Wait briefly for microtask + disk write
      await new Promise((r) => setTimeout(r, 80));

      expect(state.fotoStatus).toBe('selesai');
      expect(state.fotoUrl).toMatch(/^\/api\/v1\/storage\/menu\/\d{4}-\d{2}-\d{2}\/.+\.png$/);

      const [date, filename] = state.fotoUrl!.split('/').slice(-2);
      const loaded = await storage.readMenuImage(date, filename);
      expect(loaded.buffer.equals(fakePng)).toBe(true);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
