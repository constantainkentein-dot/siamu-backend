import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { StorageService } from './storage.service.js';

describe('StorageService (local ./uploads & UPLOAD_DIR)', () => {
  const prevUploadDir = process.env.UPLOAD_DIR;

  afterEach(async () => {
    if (prevUploadDir === undefined) {
      delete process.env.UPLOAD_DIR;
    } else {
      process.env.UPLOAD_DIR = prevUploadDir;
    }
    await rm(path.join(process.cwd(), 'uploads'), {
      recursive: true,
      force: true,
    });
  });

  it('uploads and reads back from local ./uploads storage', async () => {
    delete process.env.UPLOAD_DIR;
    const service = new StorageService();
    const payload = Buffer.from('jpg-bytes-123');
    const res = await service.uploadNota({
      buffer: payload,
      mimetype: 'image/jpeg',
    });

    expect(res.driver).toBe('local');
    expect(res.key).toMatch(/^nota\/\d{4}-\d{2}-\d{2}\/.+\.jpg$/);
    expect(res.url).toBe(`/api/v1/storage/${res.key}`);

    const [, date, filename] = res.key.split('/');
    const loaded = await service.readNota(date, filename);
    expect(loaded.mimetype).toBe('image/jpeg');
    expect(loaded.buffer.equals(payload)).toBe(true);
  });

  it('uses custom UPLOAD_DIR when configured', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'siamu-upload-test-'));
    process.env.UPLOAD_DIR = tmpDir;

    try {
      const service = new StorageService();
      expect(service.getUploadDir()).toBe(path.resolve(tmpDir));

      const payload = Buffer.from('%PDF-1.4-custom-dir');
      const res = await service.uploadNota({
        buffer: payload,
        mimetype: 'application/pdf',
      });

      const [, date, filename] = res.key.split('/');
      const loaded = await service.readNota(date, filename);
      expect(loaded.mimetype).toBe('application/pdf');
      expect(loaded.buffer.equals(payload)).toBe(true);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('rejects path traversal and invalid filenames, and throws NOT_FOUND for missing files', async () => {
    delete process.env.UPLOAD_DIR;
    const service = new StorageService();

    await expect(
      service.readNota('..', 'etc-passwd.jpg'),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    await expect(
      service.readNota('2026-12-23', '../../.env'),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    await expect(
      service.readNota('2026-12-23', '550e8400-e29b-41d4-a716-446655440000.pdf'),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('uploads and reads back menu images and validates mime/path safety', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'siamu-menu-img-test-'));
    process.env.UPLOAD_DIR = tmpDir;

    try {
      const service = new StorageService();
      const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const uploaded = await service.uploadMenuImage({
        buffer: pngBytes,
        mimetype: 'image/png',
      });

      expect(uploaded.driver).toBe('local');
      expect(uploaded.key).toMatch(/^menu\/\d{4}-\d{2}-\d{2}\/.+\.png$/);
      expect(uploaded.url).toBe(`/api/v1/storage/${uploaded.key}`);

      const [, date, filename] = uploaded.key.split('/');
      const loaded = await service.readMenuImage(date, filename);
      expect(loaded.mimetype).toBe('image/png');
      expect(loaded.buffer.equals(pngBytes)).toBe(true);

      await expect(
        service.readMenuImage('..', 'evil.png'),
      ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

      await expect(
        service.uploadMenuImage({
          buffer: pngBytes,
          mimetype: 'application/pdf',
        }),
      ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
