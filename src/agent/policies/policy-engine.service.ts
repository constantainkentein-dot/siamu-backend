import { Injectable } from '@nestjs/common';
import type { ToolHooks } from '@mastra/core/tools';
import { DomainException } from '../../common/exceptions/domain.exception.js';
import { hashCanonical } from '../../common/utils/math.util.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AgentRuntimeState } from '../agent.context.js';
import { NumberValidator } from '../validators/number.validator.js';
import {
  TOOL_REGISTRY,
  ToolPolicyMetadata,
  ToolRiskLevel,
} from './tool-registry.js';

const STRIPPED_SESSION_KEYS = new Set([
  'warung_id',
  'warungId',
  'pengguna_id',
  'penggunaId',
  'actorId',
  'userId',
  'role',
  'peran',
]);

@Injectable()
export class PolicyEngineService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly numberValidator: NumberValidator,
  ) {}

  getToolMetadata(toolName: string): ToolPolicyMetadata | null {
    return TOOL_REGISTRY[toolName] ?? null;
  }

  getRiskLevel(toolName: string): ToolRiskLevel {
    const meta = this.getToolMetadata(toolName);
    if (!meta) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        `Tool '${toolName}' tidak terdaftar di registri kebijakan`,
      );
    }
    return meta.risk;
  }

  /**
   * Ignores any tenant/user/role identifiers injected by LLM arguments (FR-AGN-07).
   */
  stripUntrustedSessionArgs(input: unknown): Record<string, unknown> {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      return {};
    }
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (!STRIPPED_SESSION_KEYS.has(k)) {
        clean[k] = v;
      }
    }
    return clean;
  }

  async checkBeforeToolCall(
    toolName: string,
    rawInput: unknown,
    runtime: AgentRuntimeState,
  ): Promise<{ proceed: true } | { proceed: false; output: unknown }> {
    const sanitizedInput = this.stripUntrustedSessionArgs(rawInput);

    if (runtime.pausedForQuestions) {
      const output = {
        paused: true,
        message: 'Menunggu jawaban pemilik warung sebelum melanjutkan',
      };
      await this.persistToolLog(runtime.runId, toolName, sanitizedInput, output, 'ditolak', 0);
      return { proceed: false, output };
    }

    if (runtime.abortController.signal.aborted) {
      const output = {
        error: 'RUN_CANCELLED',
        message: 'Run agen telah dibatalkan oleh pemilik',
      };
      await this.persistToolLog(runtime.runId, toolName, sanitizedInput, output, 'ditolak', 0);
      return { proceed: false, output };
    }

    const activeElapsedMs =
      Date.now() - runtime.startedAtMs - runtime.totalRateLimitWaitMs;
    if (activeElapsedMs > runtime.maxDurationMs) {
      runtime.limitReachedReason = `Melewati batas waktu eksekusi (${Math.round(runtime.maxDurationMs / 1000)} detik)`;
      runtime.abortController.abort(runtime.limitReachedReason);
      const output = {
        error: 'TIME_LIMIT_EXCEEDED',
        message: runtime.limitReachedReason,
      };
      await this.persistToolLog(runtime.runId, toolName, sanitizedInput, output, 'ditolak', 0);
      return { proceed: false, output };
    }

    if (runtime.stepCount >= runtime.maxSteps) {
      runtime.limitReachedReason = `Melewati batas langkah maksimum (${runtime.maxSteps} langkah)`;
      runtime.abortController.abort(runtime.limitReachedReason);
      const output = {
        error: 'STEP_LIMIT_EXCEEDED',
        message: runtime.limitReachedReason,
      };
      await this.persistToolLog(runtime.runId, toolName, sanitizedInput, output, 'ditolak', 0);
      return { proceed: false, output };
    }

    const meta = this.getToolMetadata(toolName);
    if (!meta) {
      const output = {
        error: 'UNKNOWN_TOOL',
        message: `Tool '${toolName}' tidak terdaftar di registri resmi dan ditolak oleh policy engine`,
      };
      await this.persistToolLog(runtime.runId, toolName, sanitizedInput, output, 'ditolak', 0);
      runtime.toolResults.push({
        toolName,
        input: sanitizedInput,
        output,
        status: 'ditolak',
        durasiMs: 0,
      });
      return { proceed: false, output };
    }

    if (meta.risk === 'R2') {
      const payloadHash = hashCanonical({ toolName, input: sanitizedInput });
      const persistedRejected =
        runtime.rejectedPayloadHashes.has(payloadHash) ||
        Boolean(
          await this.prisma.rejectedPayload?.findUnique({
            where: { payloadHash },
            select: { id: true },
          }),
        );
      if (persistedRejected) {
        const output = {
          error: 'DUPLICATE_REJECTED_APPROVAL',
          message:
            'Payload R2 identik pernah ditolak pada run/sesi ini dan tidak boleh diajukan ulang tanpa perubahan',
        };
        await this.persistToolLog(runtime.runId, toolName, sanitizedInput, output, 'ditolak', 0);
        return { proceed: false, output };
      }
    }

    runtime.stepCount += 1;
    const starts = runtime.toolCallStartTimes.get(toolName) ?? [];
    starts.push(Date.now());
    runtime.toolCallStartTimes.set(toolName, starts);

    return { proceed: true };
  }

  async recordAfterToolCall(
    toolName: string,
    rawInput: unknown,
    output: unknown,
    error: unknown,
    runtime: AgentRuntimeState,
  ): Promise<void> {
    const starts = runtime.toolCallStartTimes.get(toolName);
    const startTime = starts?.shift();
    const durasiMs = startTime ? Math.max(0, Date.now() - startTime) : 0;
    const sanitizedInput = this.stripUntrustedSessionArgs(rawInput);

    const status: 'sukses' | 'gagal' = error ? 'gagal' : 'sukses';
    const loggedOutput = error
      ? { error: error instanceof Error ? error.message : String(error) }
      : output;

    if (!error && output !== undefined) {
      this.numberValidator.collectNumbersFromValue(output, runtime.trackedNumbers);

      if (
        (toolName === 'cari_gambar_makanan' || toolName === 'riset_web') &&
        output &&
        typeof output === 'object'
      ) {
        const rawList =
          (output as { kandidat?: unknown[]; gambar?: unknown[] }).kandidat ??
          (output as { gambar?: unknown[] }).gambar;
        if (Array.isArray(rawList)) {
          const seenUrls = new Set(runtime.referencePhotos.map((p) => p.imageUrl));
          for (const item of rawList) {
            if (runtime.referencePhotos.length >= 6) break;
            if (
              item &&
              typeof item === 'object' &&
              typeof (item as { imageUrl?: unknown }).imageUrl === 'string' &&
              !seenUrls.has((item as { imageUrl: string }).imageUrl)
            ) {
              const cand = item as {
                judul?: string;
                imageUrl: string;
                thumbnailUrl?: string;
                sumberUrl?: string;
                provider?: string;
                lisensi?: string;
              };
              seenUrls.add(cand.imageUrl);
              runtime.referencePhotos.push({
                judul: cand.judul ?? 'Foto Makanan',
                imageUrl: cand.imageUrl,
                thumbnailUrl: cand.thumbnailUrl ?? cand.imageUrl,
                sumberUrl: cand.sumberUrl ?? cand.imageUrl,
                provider:
                  (cand.provider as
                    | 'wikipedia_id'
                    | 'wikimedia_commons'
                    | 'wikipedia_en'
                    | 'pexels'
                    | 'unsplash'
                    | 'demo') ?? 'wikipedia_id',
                ...(cand.lisensi ? { lisensi: cand.lisensi } : {}),
              });
            }
          }
        }
      }
    }

    runtime.toolResults.push({
      toolName,
      input: sanitizedInput,
      output: loggedOutput,
      status,
      durasiMs,
    });

    await this.persistToolLog(
      runtime.runId,
      toolName,
      sanitizedInput,
      loggedOutput,
      status,
      durasiMs,
    );
  }

  async recordDirectToolCall(
    runtime: AgentRuntimeState,
    toolName: string,
    input: unknown,
    output: unknown,
    status: 'sukses' | 'gagal' | 'ditolak',
    durasiMs: number,
  ): Promise<void> {
    if (status === 'sukses' && output !== undefined) {
      this.numberValidator.collectNumbersFromValue(output, runtime.trackedNumbers);
    }
    runtime.stepCount += 1;
    runtime.toolResults.push({
      toolName,
      input,
      output,
      status,
      durasiMs,
    });
    await this.persistToolLog(runtime.runId, toolName, input, output, status, durasiMs);
  }

  createMastraHooks(runtime: AgentRuntimeState): ToolHooks {
    return {
      beforeToolCall: async ({ toolName, input }) => {
        const res = await this.checkBeforeToolCall(toolName, input, runtime);
        if (!res.proceed) {
          return { proceed: false, output: res.output };
        }
      },
      afterToolCall: async ({ toolName, input, output, error }) => {
        await this.recordAfterToolCall(toolName, input, output, error, runtime);
      },
    };
  }

  private async persistToolLog(
    runId: string,
    namaTool: string,
    input: unknown,
    output: unknown,
    status: string,
    durasiMs: number,
  ): Promise<void> {
    try {
      const safeInput = JSON.parse(
        JSON.stringify(input ?? {}),
      ) as Prisma.InputJsonValue;
      const safeOutput =
        output === undefined
          ? Prisma.JsonNull
          : (JSON.parse(JSON.stringify(output)) as Prisma.InputJsonValue);

      await this.prisma.toolCallLog.create({
        data: {
          runId,
          namaTool,
          input: safeInput,
          output: safeOutput,
          status,
          durasiMs,
        },
      });
    } catch {
      // Best-effort persistence so tool-call logging errors do not corrupt domain state
    }
  }
}
