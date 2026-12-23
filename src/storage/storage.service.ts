import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DomainException } from '../common/exceptions/domain.exception.js';
import { getJakartaDateString } from '../common/utils/date.util.js';

export interface UploadedBucketObject {
  driver: 's3' | 'local';
  bucket: string;
  key: string;
  url: string;
}

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'application/pdf': 'pdf',
};

const EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  pdf: 'application/pdf',
};

const DATE_SEGMENT_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const FILENAME_REGEX = /^[0-9a-f-]+\.(jpg|png|pdf)$/i;

@Injectable()
export class StorageService {
  private readonly bucket = process.env.S3_BUCKET || '';
  private readonly endpoint = process.env.S3_ENDPOINT || '';
  private readonly publicUrl = process.env.S3_PUBLIC_URL || '';
  private readonly region = process.env.S3_REGION || 'us-east-1';
  private readonly localDir = path.join(process.cwd(), 'uploads');
  private readonly s3Client: S3Client | null;

  constructor() {
    const useS3 =
      (process.env.STORAGE_DRIVER === 's3' || Boolean(this.bucket)) &&
      Boolean(this.bucket);

    if (useS3) {
      const accessKeyId = process.env.S3_ACCESS_KEY_ID || '';
      const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY || '';
      this.s3Client = new S3Client({
        region: this.region,
        ...(this.endpoint ? { endpoint: this.endpoint } : {}),
        forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== 'false',
        ...(accessKeyId && secretAccessKey
          ? { credentials: { accessKeyId, secretAccessKey } }
          : {}),
      });
    } else {
      this.s3Client = null;
    }
  }

  async uploadNota(file: {
    buffer: Buffer;
    mimetype: string;
  }): Promise<UploadedBucketObject> {
    const ext = MIME_TO_EXT[file.mimetype] ?? 'bin';
    const dateFolder = getJakartaDateString();
    const key = `nota/${dateFolder}/${randomUUID()}.${ext}`;

    if (this.s3Client && this.bucket) {
      await this.s3Client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: file.buffer,
          ContentType: file.mimetype,
        }),
      );

      const url = this.publicUrl
        ? `${this.publicUrl.replace(/\/$/, '')}/${key}`
        : this.endpoint
          ? `${this.endpoint.replace(/\/$/, '')}/${this.bucket}/${key}`
          : `s3://${this.bucket}/${key}`;

      return {
        driver: 's3',
        bucket: this.bucket,
        key,
        url,
      };
    }

    const fullPath = path.join(this.localDir, key);
    await mkdir(path.dirname(fullPath), { recursive: true });
    await writeFile(fullPath, file.buffer);

    return {
      driver: 'local',
      bucket: 'local',
      key,
      url: `/api/v1/storage/${key}`,
    };
  }

  async readNota(
    date: string,
    filename: string,
  ): Promise<{ buffer: Buffer; mimetype: string }> {
    if (!DATE_SEGMENT_REGEX.test(date) || !FILENAME_REGEX.test(filename)) {
      throw new DomainException(
        'VALIDATION_FAILED',
        'Format path file nota tidak valid',
      );
    }

    const ext = filename.split('.').pop()?.toLowerCase() ?? '';
    const mimetype = EXT_TO_MIME[ext] ?? 'application/octet-stream';
    const key = `nota/${date}/${filename}`;

    if (this.s3Client && this.bucket) {
      try {
        const res = await this.s3Client.send(
          new GetObjectCommand({ Bucket: this.bucket, Key: key }),
        );
        const bytes = await res.Body?.transformToByteArray();
        if (!bytes) {
          throw new DomainException('NOT_FOUND', 'File nota tidak ditemukan');
        }
        return { buffer: Buffer.from(bytes), mimetype };
      } catch (err) {
        if (err instanceof DomainException) throw err;
        throw new DomainException('NOT_FOUND', 'File nota tidak ditemukan');
      }
    }

    const baseDir = path.resolve(this.localDir);
    const fullPath = path.resolve(baseDir, 'nota', date, filename);
    if (!fullPath.startsWith(`${baseDir}${path.sep}`)) {
      throw new DomainException('VALIDATION_FAILED', 'Path file tidak diizinkan');
    }

    try {
      const buffer = await readFile(fullPath);
      return { buffer, mimetype };
    } catch {
      throw new DomainException('NOT_FOUND', 'File nota tidak ditemukan');
    }
  }
}
