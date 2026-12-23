import { PutObjectCommand } from '@aws-sdk/client-s3';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StorageService } from './storage.service.js';

describe('StorageService', () => {
  const originalEnv = { ...process.env };

  afterEach(async () => {
    process.env = { ...originalEnv };
    await rm(path.join(process.cwd(), 'uploads'), {
      recursive: true,
      force: true,
    });
  });

  it('uploads to S3-compatible homeserver bucket when S3_BUCKET is configured', async () => {
    process.env.STORAGE_DRIVER = 's3';
    process.env.S3_BUCKET = 'siamu-nota';
    process.env.S3_ENDPOINT = 'http://192.168.1.50:9000';
    process.env.S3_ACCESS_KEY_ID = 'minioadmin';
    process.env.S3_SECRET_ACCESS_KEY = 'minioadmin';

    const service = new StorageService();
    const s3Internal = service as unknown as {
      s3Client: { send: ReturnType<typeof vi.fn> };
    };
    const sendSpy = vi.fn().mockResolvedValue({});
    s3Internal.s3Client.send = sendSpy;

    const res = await service.uploadNota({
      buffer: Buffer.from('pdf-bytes'),
      mimetype: 'application/pdf',
    });

    expect(res.driver).toBe('s3');
    expect(res.bucket).toBe('siamu-nota');
    expect(res.key).toMatch(/^nota\/\d{4}-\d{2}-\d{2}\/.+\.pdf$/);
    expect(res.url).toBe(`http://192.168.1.50:9000/siamu-nota/${res.key}`);
    expect(sendSpy).toHaveBeenCalledTimes(1);
    expect(sendSpy.mock.calls[0][0]).toBeInstanceOf(PutObjectCommand);
  });

  it('falls back to local ./uploads storage when S3_BUCKET is not set', async () => {
    delete process.env.S3_BUCKET;
    delete process.env.STORAGE_DRIVER;

    const service = new StorageService();
    const res = await service.uploadNota({
      buffer: Buffer.from('jpg-bytes'),
      mimetype: 'image/jpeg',
    });

    expect(res.driver).toBe('local');
    expect(res.key).toMatch(/^nota\/\d{4}-\d{2}-\d{2}\/.+\.jpg$/);
    expect(res.url).toBe(`local://${res.key}`);
  });
});
