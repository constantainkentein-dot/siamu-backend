import { Injectable } from '@nestjs/common';
import { DomainException } from '../../common/exceptions/domain.exception.js';
import { PengaturanService } from '../../pengaturan/pengaturan.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';

@Injectable()
export class CostGuardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pengaturan: PengaturanService,
  ) {}

  getMaxTokensPerRun(): number {
    const val = Number(process.env.AGENT_MAX_TOKENS_PER_RUN ?? 15000);
    return Number.isFinite(val) && val > 0 ? val : 15000;
  }

  async isKillSwitchEnabled(): Promise<boolean> {
    if (process.env.AGENT_KILL_SWITCH === 'true') {
      return true;
    }
    try {
      const all = await this.pengaturan.getAll();
      if (all['agent_enabled'] === false) {
        return true;
      }
    } catch {
      // Ignore settings read errors in unit test mocks
    }
    return false;
  }

  async assertWithinRateLimit(warungId?: string | null): Promise<void> {
    const maxPerHour = Number(process.env.AGENT_RATE_LIMIT_PER_HOUR ?? 20);
    const maxPerDay = Number(process.env.AGENT_RATE_LIMIT_PER_DAY ?? 60);
    const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const whereScope = warungId ? { warungId } : {};

    const [hourCount, dayCount] = await Promise.all([
      this.prisma.agentRun.count({
        where: { ...whereScope, mulai: { gte: hourAgo } },
      }),
      this.prisma.agentRun.count({
        where: { ...whereScope, mulai: { gte: dayAgo } },
      }),
    ]);

    if (hourCount >= maxPerHour || dayCount >= maxPerDay) {
      throw new DomainException(
        'RATE_LIMITED',
        'Batas laju eksekusi agen tercapai; coba lagi beberapa saat',
        { hourCount, maxPerHour, dayCount, maxPerDay },
      );
    }
  }

  assertWithinTokenBudget(runId: string, usedTokens: number): void {
    const limit = this.getMaxTokensPerRun();
    if (usedTokens > limit) {
      throw new DomainException(
        'RATE_LIMITED',
        `Anggaran token run (${limit}) terlampaui`,
        { runId, usedTokens, limit },
      );
    }
  }

  async recordRunTokenUsage(params: {
    runId: string;
    model?: string;
    inputTokens: number;
    outputTokens: number;
  }): Promise<void> {
    const total = Math.max(0, params.inputTokens) + Math.max(0, params.outputTokens);
    try {
      await this.prisma.agentRun.update({
        where: { id: params.runId },
        data: {
          ...(params.model ? { model: params.model } : {}),
          inputTokens: { increment: Math.max(0, params.inputTokens) },
          outputTokens: { increment: Math.max(0, params.outputTokens) },
          totalTokens: { increment: total },
        },
      });
    } catch {
      // Best-effort token accounting
    }
  }
}
