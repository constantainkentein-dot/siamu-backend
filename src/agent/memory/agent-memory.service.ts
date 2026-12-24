import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InMemoryStore, type MastraCompositeStore } from '@mastra/core/storage';
import { Memory } from '@mastra/memory';
import { PostgresStore } from '@mastra/pg';
import { z } from 'zod';
import { stripControlChars } from '../../kuesioner/katalog-pertanyaan.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { neutralizeInjectionText } from '../agent.context.js';

export const warungWorkingMemorySchema = z.object({
  jamBuka: z.string().max(10).optional(),
  jamTutup: z.string().max(10).optional(),
  gayaTeksWA: z.string().max(100).optional(),
  catatanPemilik: z.array(z.string().max(120)).max(10).optional(),
});

export type WarungWorkingMemory = z.infer<typeof warungWorkingMemorySchema>;

@Injectable()
export class AgentMemoryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AgentMemoryService.name);
  private readonly storage: MastraCompositeStore;
  private readonly isPostgresStorage: boolean;
  private readonly evaluationMemory: Memory;
  private readonly plannerMemory: Memory;

  constructor(
    @Optional() private readonly prisma?: PrismaService,
    @Optional()
    @Inject('MASTRA_MEMORY_STORAGE')
    storageOverride?: MastraCompositeStore,
  ) {
    const driver = process.env.MASTRA_MEMORY_DRIVER?.trim().toLowerCase();
    const dbUrl = process.env.DATABASE_URL?.trim();
    const isTestEnv = Boolean(process.env.VITEST);

    if (storageOverride) {
      this.storage = storageOverride;
      this.isPostgresStorage = false;
    } else if (dbUrl && driver !== 'memory' && !isTestEnv) {
      this.storage = new PostgresStore({
        id: 'siamu-mastra-pg',
        connectionString: dbUrl,
        schemaName: 'mastra',
      });
      this.isPostgresStorage = true;
    } else {
      this.storage = new InMemoryStore({ id: 'siamu-mastra-memory' });
      this.isPostgresStorage = false;
    }

    // agentManaged: false ensures working memory is read-only for the LLM
    // (only trusted backend code updates preferences after owner confirmation).
    this.evaluationMemory = new Memory({
      storage: this.storage,
      options: {
        lastMessages: 12,
        workingMemory: {
          enabled: true,
          scope: 'resource',
          schema: warungWorkingMemorySchema,
          agentManaged: false,
        },
      },
    });

    this.plannerMemory = new Memory({
      storage: this.storage,
      options: {
        lastMessages: 12,
        workingMemory: {
          enabled: true,
          scope: 'resource',
          schema: warungWorkingMemorySchema,
          agentManaged: false,
        },
      },
    });
  }

  async onModuleInit(): Promise<void> {
    if (!this.isPostgresStorage) return;
    try {
      if (this.prisma?.$executeRawUnsafe) {
        await this.prisma.$executeRawUnsafe(
          'CREATE SCHEMA IF NOT EXISTS "mastra"',
        );
      }
      await this.storage.init();
      this.logger.log(
        'Mastra PostgresStore initialized (schema=mastra, workingMemory scope=resource)',
      );
    } catch (err) {
      this.logger.warn(
        `Mastra PostgresStore init skipped: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.isPostgresStorage) return;
    try {
      const store = this.storage as unknown as {
        pool?: { end?: () => Promise<void> };
        db?: { $pool?: { end?: () => Promise<void> } };
      };
      if (typeof store.pool?.end === 'function') {
        await store.pool.end();
      } else if (typeof store.db?.$pool?.end === 'function') {
        await store.db.$pool.end();
      }
    } catch {
      // Best-effort cleanup
    }
  }

  getStorage(): MastraCompositeStore {
    return this.storage;
  }

  getEvaluationMemory(): Memory {
    return this.evaluationMemory;
  }

  getPlannerMemory(): Memory {
    return this.plannerMemory;
  }

  getResourceId(warungId?: string | null): string {
    return `warung:${warungId ?? 'default'}`;
  }

  getEvaluationThreadId(evaluasiId: string): string {
    return `evaluasi:${evaluasiId}`;
  }

  getPlannerThreadId(runId: string): string {
    return `menu:${runId}`;
  }

  /**
   * Sanitizes and persists soft warung preferences into resource-scoped working memory
   * from trusted backend mutations (owner settings / confirmation).
   */
  async syncWarungPreferences(
    warungId: string,
    patch: Partial<WarungWorkingMemory>,
  ): Promise<WarungWorkingMemory> {
    const resourceId = this.getResourceId(warungId);
    const threadId = `prefs:${warungId}`;

    let existingParsed: WarungWorkingMemory = {};
    try {
      const thread = await this.evaluationMemory.getThreadById({
        threadId,
        resourceId,
      });
      if (!thread) {
        await this.evaluationMemory.createThread({
          threadId,
          resourceId,
          title: `Preferensi ${warungId}`,
          saveThread: true,
        });
      }

      const rawExisting = await this.evaluationMemory.getWorkingMemory({
        threadId,
        resourceId,
      });
      if (rawExisting) {
        const parsedJson = JSON.parse(rawExisting) as unknown;
        const validated = warungWorkingMemorySchema.safeParse(parsedJson);
        if (validated.success) {
          existingParsed = validated.data;
        }
      }
    } catch {
      existingParsed = {};
    }

    const sanitizedCatatan = patch.catatanPemilik
      ? patch.catatanPemilik
          .map((c) => neutralizeInjectionText(stripControlChars(c)).slice(0, 120))
          .filter((c) => c.length > 0)
          .slice(0, 10)
      : existingParsed.catatanPemilik;

    const merged: WarungWorkingMemory = {
      ...(existingParsed.jamBuka ? { jamBuka: existingParsed.jamBuka } : {}),
      ...(existingParsed.jamTutup ? { jamTutup: existingParsed.jamTutup } : {}),
      ...(existingParsed.gayaTeksWA
        ? { gayaTeksWA: existingParsed.gayaTeksWA }
        : {}),
      ...(patch.jamBuka !== undefined
        ? { jamBuka: stripControlChars(patch.jamBuka).slice(0, 10) }
        : {}),
      ...(patch.jamTutup !== undefined
        ? { jamTutup: stripControlChars(patch.jamTutup).slice(0, 10) }
        : {}),
      ...(patch.gayaTeksWA !== undefined
        ? {
            gayaTeksWA: neutralizeInjectionText(
              stripControlChars(patch.gayaTeksWA),
            ).slice(0, 100),
          }
        : {}),
      ...(sanitizedCatatan && sanitizedCatatan.length > 0
        ? { catatanPemilik: sanitizedCatatan }
        : {}),
    };

    try {
      await this.evaluationMemory.updateWorkingMemory({
        threadId,
        resourceId,
        workingMemory: JSON.stringify(merged),
      });
    } catch (err) {
      this.logger.warn(
        `Failed to sync working memory for ${resourceId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    return merged;
  }
}
