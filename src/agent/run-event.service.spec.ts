import { EventEmitter } from 'node:events';
import type { Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../prisma/prisma.service.js';
import { RunEventService } from './run-event.service.js';

function createMockResponse() {
  const emitter = new EventEmitter();
  const headers: Record<string, string> = {};
  const chunks: string[] = [];

  const res = Object.assign(emitter, {
    statusCode: 200,
    writableEnded: false,
    status: vi.fn((code: number) => {
      res.statusCode = code;
      return res;
    }),
    setHeader: vi.fn((k: string, v: string) => {
      headers[k] = v;
    }),
    flushHeaders: vi.fn(),
    write: vi.fn((chunk: string) => {
      chunks.push(chunk);
      return true;
    }),
    end: vi.fn(() => {
      res.writableEnded = true;
    }),
  });

  return { res: res as unknown as Response, headers, chunks };
}

describe('RunEventService (SSE + Last-Event-ID replay)', () => {
  let service: RunEventService;
  let storedEvents: Array<{
    id: string;
    runId: string;
    seq: number;
    event: string;
    data: unknown;
    dibuatPada: Date;
  }>;
  let prisma: Record<string, any>;

  beforeEach(() => {
    storedEvents = [];
    prisma = {
      runEvent: {
        aggregate: vi.fn(async ({ where }: { where: { runId: string } }) => {
          const matching = storedEvents.filter((e) => e.runId === where.runId);
          const maxSeq = matching.reduce((m, e) => Math.max(m, e.seq), 0);
          return { _max: { seq: matching.length > 0 ? maxSeq : null } };
        }),
        create: vi.fn(async ({ data }: { data: { runId: string; seq: number; event: string; data: unknown } }) => {
          const row = {
            id: `ev-${data.seq}`,
            runId: data.runId,
            seq: data.seq,
            event: data.event,
            data: data.data,
            dibuatPada: new Date(),
          };
          storedEvents.push(row);
          return row;
        }),
        findMany: vi.fn(async ({ where }: { where: { runId: string; seq: { gt: number } } }) =>
          storedEvents
            .filter((e) => e.runId === where.runId && e.seq > where.seq.gt)
            .sort((a, b) => a.seq - b.seq),
        ),
      },
      $transaction: vi.fn(async (cb: (tx: typeof prisma) => unknown) => cb(prisma)),
    };

    service = new RunEventService(prisma as unknown as PrismaService);
  });

  it('allocates sequential seq numbers per runId', async () => {
    const e1 = await service.emit('run-1', 'run.mulai', { runId: 'run-1' });
    const e2 = await service.emit('run-1', 'pertanyaan.diajukan', { ronde: 1 });
    const other = await service.emit('run-2', 'run.mulai', { runId: 'run-2' });

    expect(e1.seq).toBe(1);
    expect(e2.seq).toBe(2);
    expect(other.seq).toBe(1);
  });

  it('sets anti-buffering headers, replays missed events after Last-Event-ID without duplicates, and closes on run.akhir', async () => {
    await service.emit('run-1', 'run.mulai', { runId: 'run-1' });
    await service.emit('run-1', 'pertanyaan.diajukan', { sesiId: 's1', ronde: 1, jumlah: 3 });

    const { res, headers, chunks } = createMockResponse();
    await service.streamRun('run-1', '1', res, { pingIntervalMs: 60_000 });

    expect(headers['Content-Type']).toBe('text/event-stream; charset=utf-8');
    expect(headers['Cache-Control']).toBe('no-cache, no-transform');
    expect(headers['X-Accel-Buffering']).toBe('no');

    // Only seq=2 should be replayed (seq=1 skipped due to Last-Event-ID=1)
    const initialText = chunks.join('');
    expect(initialText).not.toContain('id: 1\n');
    expect(initialText).toContain('id: 2\nevent: pertanyaan.diajukan\n');

    // Live emission after replay continues at seq=3 and closes on run.akhir
    await service.emit('run-1', 'run.akhir', { status: 'SELESAI' });
    const fullText = chunks.join('');
    expect(fullText).toContain('id: 3\nevent: run.akhir\n');
    expect((res as unknown as { writableEnded: boolean }).writableEnded).toBe(true);
  });

  it('replays past an intermediate MENUNGGU_JAWABAN run.akhir when newer events already exist in DB', async () => {
    await service.emit('run-multi', 'run.mulai', { runId: 'run-multi' });
    await service.emit('run-multi', 'run.akhir', { status: 'MENUNGGU_JAWABAN' });
    await service.emit('run-multi', 'evaluasi.diperbarui', { evaluasiId: 'ev-1' });
    await service.emit('run-multi', 'run.akhir', { status: 'SELESAI' });

    const { res, chunks } = createMockResponse();
    await service.streamRun('run-multi', '1', res, { pingIntervalMs: 60_000 });

    const text = chunks.join('');
    expect(text).toContain('id: 2\nevent: run.akhir\n');
    expect(text).toContain('id: 3\nevent: evaluasi.diperbarui\n');
    expect(text).toContain('id: 4\nevent: run.akhir\n');
    expect((res as unknown as { writableEnded: boolean }).writableEnded).toBe(true);
  });

  it('keeps SSE stream open when live run.akhir carries status MENUNGGU_JAWABAN and closes on SELESAI', async () => {
    const { res, chunks } = createMockResponse();
    await service.streamRun('run-r1-r2', undefined, res, { pingIntervalMs: 60_000 });

    await service.emit('run-r1-r2', 'pertanyaan.diajukan', { ronde: 1, jumlah: 5 });
    await service.emit('run-r1-r2', 'run.akhir', { status: 'MENUNGGU_JAWABAN' });

    expect((res as unknown as { writableEnded: boolean }).writableEnded).toBe(false);

    await service.emit('run-r1-r2', 'saran.dibuat', { saranId: 's-1', jenis: 'HARGA' });
    await service.emit('run-r1-r2', 'run.akhir', { status: 'SELESAI' });

    const text = chunks.join('');
    expect(text).toContain('event: pertanyaan.diajukan');
    expect(text).toContain('event: saran.dibuat');
    expect(text).toContain('"SELESAI"');
    expect((res as unknown as { writableEnded: boolean }).writableEnded).toBe(true);
  });
});
