import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DomainException } from '../common/exceptions/domain.exception.js';
import { getJakartaDateString } from '../common/utils/date.util.js';

export interface UploadedFileResult {
  driver: 'local';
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

const MENU_IMAGE_MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const MENU_IMAGE_EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

const DATE_SEGMENT_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const FILENAME_REGEX = /^[0-9a-f-]+\.(jpg|png|pdf)$/i;
const MENU_FILENAME_REGEX = /^[0-9a-f-]+\.(jpg|png|webp)$/i;

@Injectable()
export class StorageService {
  private readonly localDir = path.resolve(
    process.env.UPLOAD_DIR?.trim() || path.join(process.cwd(), 'uploads'),
  );

  getUploadDir(): string {
    return this.localDir;
  }

  async uploadNota(file: {
    buffer: Buffer;
    mimetype: string;
  }): Promise<UploadedFileResult> {
    const ext = MIME_TO_EXT[file.mimetype] ?? 'bin';
    const dateFolder = getJakartaDateString();
    const key = `nota/${dateFolder}/${randomUUID()}.${ext}`;

    const fullPath = path.join(this.localDir, key);
    await mkdir(path.dirname(fullPath), { recursive: true });
    await writeFile(fullPath, file.buffer);

    return {
      driver: 'local',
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

  async uploadMenuImage(file: {
    buffer: Buffer;
    mimetype: string;
  }): Promise<UploadedFileResult> {
    const ext = MENU_IMAGE_MIME_TO_EXT[file.mimetype.toLowerCase()];
    if (!ext) {
      throw new DomainException(
        'VALIDATION_FAILED',
        `Format gambar menu tidak didukung: ${file.mimetype}`,
      );
    }

    const dateFolder = getJakartaDateString();
    const key = `menu/${dateFolder}/${randomUUID()}.${ext}`;

    const fullPath = path.join(this.localDir, key);
    await mkdir(path.dirname(fullPath), { recursive: true });
    await writeFile(fullPath, file.buffer);

    return {
      driver: 'local',
      key,
      url: `/api/v1/storage/${key}`,
    };
  }

  async readMenuImage(
    date: string,
    filename: string,
  ): Promise<{ buffer: Buffer; mimetype: string }> {
    if (!DATE_SEGMENT_REGEX.test(date) || !MENU_FILENAME_REGEX.test(filename)) {
      throw new DomainException(
        'VALIDATION_FAILED',
        'Format path foto menu tidak valid',
      );
    }

    const ext = filename.split('.').pop()?.toLowerCase() ?? '';
    const mimetype = MENU_IMAGE_EXT_TO_MIME[ext] ?? 'application/octet-stream';

    const baseDir = path.resolve(this.localDir);
    const fullPath = path.resolve(baseDir, 'menu', date, filename);
    if (!fullPath.startsWith(`${baseDir}${path.sep}`)) {
      throw new DomainException('VALIDATION_FAILED', 'Path file tidak diizinkan');
    }

    try {
      const buffer = await readFile(fullPath);
      return { buffer, mimetype };
    } catch {
      throw new DomainException('NOT_FOUND', 'Foto menu tidak ditemukan');
    }
  }
}
