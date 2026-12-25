import { Injectable, OnModuleDestroy } from '@nestjs/common';
import type { Response } from 'express';
import { Subject } from 'rxjs';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface EmittedRunEvent {
  id: string;
  runId: string;
  seq: number;
  event: string;
  data: unknown;
  dibuatPada: Date;
}

const DEFAULT_PING_INTERVAL_MS = 15_000;
const DEFAULT_STREAM_HARD_CAP_MS = 10 * 60 * 1000;

@Injectable()
export class RunEventService implements OnModuleDestroy {
  private readonly subjects = new Map<string, Subject<EmittedRunEvent>>();

  constructor(private readonly prisma: PrismaService) {}

  onModuleDestroy(): void {
    for (const subject of this.subjects.values()) {
      subject.complete();
    }
    this.subjects.clear();
  }

  private getOrCreateSubject(runId: string): Subject<EmittedRunEvent> {
    let subj = this.subjects.get(runId);
    if (!subj || subj.closed) {
      subj = new Subject<EmittedRunEvent>();
      this.subjects.set(runId, subj);
    }
    return subj;
  }

  async emit(
    runId: string,
    event: string,
    data: unknown,
  ): Promise<EmittedRunEvent> {
    const safeData = JSON.parse(
      JSON.stringify(data ?? {}),
    ) as Prisma.InputJsonValue;

    let created: EmittedRunEvent | null = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        created = await this.prisma.$transaction(async (tx) => {
          const agg = await tx.runEvent.aggregate({
            where: { runId },
            _max: { seq: true },
          });
          const nextSeq = (agg._max.seq ?? 0) + 1;
          return tx.runEvent.create({
            data: {
              runId,
              seq: nextSeq,
              event,
              data: safeData,
            },
          });
        });
        break;
      } catch (err) {
        const isUniqueCollision =
          typeof err === 'object' &&
          err !== null &&
          'code' in err &&
          (err as { code?: string }).code === 'P2002';
        if (!isUniqueCollision || attempt === 4) {
          throw err;
        }
      }
    }

    if (!created) {
      throw new Error(`Failed to persist run_event for runId=${runId}`);
    }

    const subj = this.subjects.get(runId);
    if (subj && !subj.closed) {
      subj.next(created);
    }

    return created;
  }

  async listEventsAfter(
    runId: string,
    lastSeq: number,
  ): Promise<EmittedRunEvent[]> {
    return this.prisma.runEvent.findMany({
      where: {
        runId,
        seq: { gt: lastSeq },
      },
      orderBy: { seq: 'asc' },
    });
  }

  async streamRun(
    runId: string,
    lastEventIdHeader: string | undefined,
    res: Response,
    options?: {
      pingIntervalMs?: number;
      hardCapMs?: number;
    },
  ): Promise<void> {
    const pingIntervalMs = options?.pingIntervalMs ?? DEFAULT_PING_INTERVAL_MS;
    const hardCapMs = options?.hardCapMs ?? DEFAULT_STREAM_HARD_CAP_MS;

    const parsedLastSeq = Number.parseInt(lastEventIdHeader ?? '', 10);
    let lastSentSeq =
      Number.isFinite(parsedLastSeq) && parsedLastSeq > 0 ? parsedLastSeq : 0;

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const subject = this.getOrCreateSubject(runId);
    const bufferDuringReplay: EmittedRunEvent[] = [];
    let replaying = true;
    let closed = false;
    let pingTimer: ReturnType<typeof setInterval> | undefined;
    let capTimer: ReturnType<typeof setTimeout> | undefined;
    let sub: { unsubscribe: () => void } | undefined;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (pingTimer) clearInterval(pingTimer);
      if (capTimer) clearTimeout(capTimer);
      sub?.unsubscribe();
      if (!res.writableEnded) {
        res.end();
      }
    };

    const writeEvent = (
      ev: EmittedRunEvent,
      allowCloseOnTerminal = true,
    ): boolean => {
      if (closed || res.writableEnded) return true;
      if (ev.seq <= lastSentSeq) return false;
      lastSentSeq = ev.seq;

      res.write(`id: ${ev.seq}\n`);
      res.write(`event: ${ev.event}\n`);
      res.write(`data: ${JSON.stringify(ev.data)}\n\n`);

      const evStatus =
        ev.data &&
        typeof ev.data === 'object' &&
        typeof (ev.data as { status?: unknown }).status === 'string'
          ? (ev.data as { status: string }).status.toUpperCase()
          : '';
      const isTerminalRunEnd =
        ev.event === 'run.gagal' ||
        (ev.event === 'run.akhir' && evStatus !== 'MENUNGGU_JAWABAN');

      if (allowCloseOnTerminal && isTerminalRunEnd) {
        cleanup();
        return true;
      }
      return false;
    };

    res.on('close', cleanup);

    sub = subject.subscribe({
      next: (ev) => {
        if (replaying) {
          bufferDuringReplay.push(ev);
          return;
        }
        writeEvent(ev, true);
      },
      complete: cleanup,
    });

    try {
      const missed = await this.listEventsAfter(runId, lastSentSeq);
      for (let i = 0; i < missed.length; i++) {
        const isLastReplayed =
          i === missed.length - 1 && bufferDuringReplay.length === 0;
        if (writeEvent(missed[i], isLastReplayed)) {
          return;
        }
      }
      replaying = false;

      for (let i = 0; i < bufferDuringReplay.length; i++) {
        const isLastBuffered = i === bufferDuringReplay.length - 1;
        if (writeEvent(bufferDuringReplay[i], isLastBuffered)) {
          return;
        }
      }
    } catch {
      cleanup();
      return;
    }

    pingTimer = setInterval(() => {
      if (closed || res.writableEnded) return;
      res.write(`event: ping\n`);
      res.write(
        `data: ${JSON.stringify({ waktuServer: new Date().toISOString() })}\n\n`,
      );
    }, pingIntervalMs);

    capTimer = setTimeout(() => {
      cleanup();
    }, hardCapMs);
  }
}
