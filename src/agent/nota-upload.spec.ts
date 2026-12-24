import { describe, expect, it, vi } from 'vitest';
import { PeranPengguna } from '../generated/prisma/enums.js';
import { AgentService } from './agent.service.js';

describe('Nota Upload (JPG / PNG / PDF)', () => {
  const mockUser = {
    id: 'user-1',
    nama: 'Pemilik',
    email: 'pemilik@siamu.id',
    peran: PeranPengguna.pemilik,
    kontak: null,
    aktif: true,
  };

  function createServiceWithSpy() {
    const svc = Object.create(AgentService.prototype) as AgentService & {
      extractNota: ReturnType<typeof vi.fn>;
    };
    svc.extractNota = vi.fn().mockResolvedValue({ imporId: 'imp-1', status: 'menunggu_konfirmasi' });
    return svc;
  }

  it('accepts image/jpeg, image/jpg, image/png, and application/pdf with rawText fallback', async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    const prevGoogleKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;

    try {
      const svc = createServiceWithSpy() as unknown as {
        extractNotaFromImage: AgentService['extractNotaFromImage'];
        extractNota: ReturnType<typeof vi.fn>;
        storageService: { uploadNota: ReturnType<typeof vi.fn> };
      };
      svc.storageService = {
        uploadNota: vi.fn().mockResolvedValue({
          driver: 'local',
          key: 'nota/2026-12-23/test.pdf',
          url: '/api/v1/storage/nota/2026-12-23/test.pdf',
        }),
      };
      const buf = Buffer.from('fake-bytes');

      for (const mimetype of ['image/jpeg', 'image/jpg', 'image/png', 'application/pdf']) {
        const res = await svc.extractNotaFromImage(
          { buffer: buf, mimetype, originalname: 'nota.dat', size: buf.length },
          { rawText: 'Ayam Fillet 3 kg 114000', nomorNota: 'N-1' },
          mockUser,
        );
        expect(res).toEqual({
          imporId: 'imp-1',
          status: 'menunggu_konfirmasi',
          fileUrl: '/api/v1/storage/nota/2026-12-23/test.pdf',
          storageDriver: 'local',
        });
      }
      expect(svc.storageService.uploadNota).toHaveBeenCalledTimes(4);
      expect(svc.extractNota).toHaveBeenCalledTimes(4);
    } finally {
      if (prevKey) process.env.GEMINI_API_KEY = prevKey;
      if (prevGoogleKey) process.env.GOOGLE_GENERATIVE_AI_API_KEY = prevGoogleKey;
    }
  });

  it('rejects unsupported MIME types (e.g. text/plain) and files > 10 MB', async () => {
    const svc = createServiceWithSpy();
    const buf = Buffer.from('hello');

    await expect(
      svc.extractNotaFromImage(
        { buffer: buf, mimetype: 'text/plain', originalname: 'bad.txt', size: buf.length },
        { rawText: 'Ayam 1 kg 36000' },
        mockUser,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    await expect(
      svc.extractNotaFromImage(
        {
          buffer: buf,
          mimetype: 'application/pdf',
          originalname: 'huge.pdf',
          size: 10 * 1024 * 1024 + 1,
        },
        { rawText: 'Ayam 1 kg 36000' },
        mockUser,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('async mode immediately returns 202 diproses payload and completes staging in background', async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    const prevGoogleKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;

    try {
      const svc = Object.create(AgentService.prototype) as unknown as {
        extractNotaFromImage: AgentService['extractNotaFromImage'];
        logger: { warn: ReturnType<typeof vi.fn> };
        storageService: { uploadNota: ReturnType<typeof vi.fn> };
        stokService: {
          createPendingNotaImpor: ReturnType<typeof vi.fn>;
          completePendingNotaImpor: ReturnType<typeof vi.fn>;
          failPendingNotaImpor: ReturnType<typeof vi.fn>;
        };
      };
      svc.logger = { warn: vi.fn() };
      svc.storageService = {
        uploadNota: vi.fn().mockResolvedValue({
          driver: 'local',
          key: 'nota/2026-12-24/async.jpg',
          url: '/api/v1/storage/nota/2026-12-24/async.jpg',
        }),
      };
      svc.stokService = {
        createPendingNotaImpor: vi.fn().mockResolvedValue({
          id: 'imp-async-1',
          status: 'diproses',
          fileUrl: '/api/v1/storage/nota/2026-12-24/async.jpg',
        }),
        completePendingNotaImpor: vi.fn().mockResolvedValue({
          id: 'imp-async-1',
          status: 'menunggu_konfirmasi',
        }),
        failPendingNotaImpor: vi.fn().mockResolvedValue({}),
      };

      const buf = Buffer.from('jpg-bytes');
      const res = await svc.extractNotaFromImage(
        { buffer: buf, mimetype: 'image/jpeg', originalname: 'nota.jpg', size: buf.length },
        { rawText: 'Ayam Fillet 2 kg 72000', nomorNota: 'N-ASYNC-1', async: true },
        mockUser,
      );

      expect(res).toEqual({
        imporId: 'imp-async-1',
        status: 'diproses',
        fileUrl: '/api/v1/storage/nota/2026-12-24/async.jpg',
        storageDriver: 'local',
        async: true,
      });

      // Allow background promise microtasks to settle
      await new Promise((r) => setTimeout(r, 20));
      expect(svc.stokService.completePendingNotaImpor).toHaveBeenCalledTimes(1);
      expect(svc.stokService.failPendingNotaImpor).not.toHaveBeenCalled();
    } finally {
      if (prevKey) process.env.GEMINI_API_KEY = prevKey;
      if (prevGoogleKey) process.env.GOOGLE_GENERATIVE_AI_API_KEY = prevGoogleKey;
    }
  });

  it('async mode transitions impor_stok to ditolak with error message if background vision fails', async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    const prevGoogleKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;

    try {
      const svc = Object.create(AgentService.prototype) as unknown as {
        extractNotaFromImage: AgentService['extractNotaFromImage'];
        logger: { warn: ReturnType<typeof vi.fn> };
        storageService: { uploadNota: ReturnType<typeof vi.fn> };
        stokService: {
          createPendingNotaImpor: ReturnType<typeof vi.fn>;
          completePendingNotaImpor: ReturnType<typeof vi.fn>;
          failPendingNotaImpor: ReturnType<typeof vi.fn>;
        };
      };
      svc.logger = { warn: vi.fn() };
      svc.storageService = {
        uploadNota: vi.fn().mockResolvedValue({
          driver: 'local',
          key: 'nota/2026-12-24/fail.jpg',
          url: '/api/v1/storage/nota/2026-12-24/fail.jpg',
        }),
      };
      svc.stokService = {
        createPendingNotaImpor: vi.fn().mockResolvedValue({
          id: 'imp-async-fail',
          status: 'diproses',
        }),
        completePendingNotaImpor: vi.fn(),
        failPendingNotaImpor: vi.fn().mockResolvedValue({}),
      };

      const buf = Buffer.from('jpg-bytes');
      const res = await svc.extractNotaFromImage(
        { buffer: buf, mimetype: 'image/jpeg', originalname: 'nota.jpg', size: buf.length },
        { async: true },
        mockUser,
      );

      expect(res.status).toBe('diproses');
      await new Promise((r) => setTimeout(r, 20));
      expect(svc.stokService.failPendingNotaImpor).toHaveBeenCalledWith(
        'imp-async-fail',
        expect.stringContaining('GEMINI_API_KEY'),
      );
      expect(svc.stokService.completePendingNotaImpor).not.toHaveBeenCalled();
    } finally {
      if (prevKey) process.env.GEMINI_API_KEY = prevKey;
      if (prevGoogleKey) process.env.GOOGLE_GENERATIVE_AI_API_KEY = prevGoogleKey;
    }
  });
});
