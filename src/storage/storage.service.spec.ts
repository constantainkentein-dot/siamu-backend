import { rm } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { StorageService } from './storage.service.js';

describe('StorageService (local ./uploads)', () => {
  afterEach(async () => {
    await rm(path.join(process.cwd(), 'uploads'), {
      recursive: true,
      force: true,
    });
  });

  it('uploads and reads back from local ./uploads storage', async () => {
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

  it('rejects path traversal and invalid filenames, and throws NOT_FOUND for missing files', async () => {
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
});
