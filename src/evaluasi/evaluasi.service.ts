import { Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AgentMemoryService } from '../agent/memory/agent-memory.service.js';
import { CostGuardService } from '../agent/policies/cost-guard.service.js';
import { RunEventService } from '../agent/run-event.service.js';
import { ApprovalService } from '../approval/approval.service.js';
import { AuditService } from '../audit/audit.service.js';
import { DomainException } from '../common/exceptions/domain.exception.js';
import {
  diffDays,
  formatDateOnly,
  getJakartaDateString,
  parseDateOnly,
  resolveTipeHari,
} from '../common/utils/date.util.js';
import { roundHalfUpDecimals } from '../common/utils/math.util.js';
import type { BuktiAngka, RingkasanRun } from '../contracts/kontrak.js';
import {
  JenisApproval,
  JenisSaranPenyesuaian,
  KeluhanHarga,
  KendalaTambah,
  KodePertanyaan,
  PeranPengguna,
  Prisma,
  StatusEvaluasi,
  StatusPermintaanUbahHarga,
  StatusSaranPenyesuaian,
  StatusSesiPertanyaan,
  TipeHariEvaluasi,
  TipeMutasiStok,
} from '../generated/prisma/client.js';
import { HppService } from '../hpp/hpp.service.js';
import {
  buildDeterministicFallbackQuestions,
  type CatalogHydrationContext,
  type EvaluationGap,
  sanitizeFreeTextAnswer,
} from '../kuesioner/katalog-pertanyaan.js';
import {
  JawabSesiDto,
  normalizeJawabanItems,
  PertanyaanItem,
} from '../kuesioner/kuesioner.schemas.js';
import { KuesionerService } from '../kuesioner/kuesioner.service.js';
import { PengaturanService } from '../pengaturan/pengaturan.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DemoReplayProvider } from './demo/demo-replay.provider.js';
import {
  calculateNextPortions as calculateNextPortionsPure,
  computeSellOutSpeed as computeSellOutSpeedPure,
  evaluatePostPriceImpactPure,
  evaluatePriceSignal as evaluatePriceSignalPure,
} from './evaluator/evaluator.engine.js';
import type { HistoryWindowRow } from './evaluator/evaluator.types.js';
import { EvaluasiAgentService } from './evaluasi-agent.service.js';
import {
  MulaiEvaluasiDto,
  UpdateWarungEvalSettingsDto,
} from './evaluasi.schemas.js';

export type { HistoryWindowRow };

@Injectable()
export class EvaluasiService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly kuesionerService: KuesionerService,
    private readonly pengaturan: PengaturanService,
    private readonly hppService: HppService,
    private readonly approvalService: ApprovalService,
    @Optional() private readonly auditService?: AuditService,
    @Optional() private readonly costGuard?: CostGuardService,
    @Optional() private readonly runEventService?: RunEventService,
    @Optional() private readonly evaluasiAgent?: EvaluasiAgentService,
    @Optional() private readonly demoReplay?: DemoReplayProvider,
    @Optional() private readonly agentMemory?: AgentMemoryService,
  ) {}

  async startEvaluation(
    dto: MulaiEvaluasiDto,
    actor: { id: string; warungId?: string | null },
  ) {
    const todayStr = getJakartaDateString();
    const ageDays = diffDays(dto.tanggal, todayStr);
    if (ageDays > 7 || ageDays < 0) {
      throw new DomainException(
        'VALIDATION_FAILED',
        'Evaluasi hanya dapat dijalankan untuk hari ini hingga 7 hari ke belakang',
      );
    }

    const warung = actor.warungId
      ? await this.prisma.warung.findUnique({ where: { id: actor.warungId } })
      : await this.prisma.warung.findFirst({ where: { aktif: true } });

    const effectiveWarungId = warung?.id ?? actor.warungId ?? null;

    await this.cleanupStaleRuns(effectiveWarungId);

    if (this.costGuard) {
      await this.costGuard.assertWithinRateLimit(effectiveWarungId);
    }

    const activeRun = await this.prisma.agentRun.findFirst({
      where: {
        ...(effectiveWarungId ? { warungId: effectiveWarungId } : {}),
        status: {
          in: ['berjalan', 'menunggu_jawaban', 'BERJALAN', 'MENUNGGU_JAWABAN'],
        },
      },
      select: { id: true },
    });
    if (activeRun) {
      throw new DomainException(
        'RUN_AKTIF',
        'Masih ada run agen yang sedang berjalan atau menunggu jawaban untuk warung ini',
      );
    }

    const tanggalDate = parseDateOnly(dto.tanggal);
    const holidayRow = this.prisma.hariLibur?.findUnique
      ? await this.prisma.hariLibur.findUnique({
          where: { tanggal: tanggalDate },
          select: { tanggal: true },
        })
      : null;
    const holidaySet = holidayRow ? new Set([dto.tanggal]) : undefined;
    const tipeHari =
      (dto.tipeHari as TipeHariEvaluasi | undefined) ??
      (resolveTipeHari(dto.tanggal, holidaySet) as TipeHariEvaluasi);

    const jamBuka = warung?.jamBuka ?? '08:00';
    const jamTutup = warung?.jamTutup ?? '20:00';
    const isDemo = this.demoReplay?.isDemoMode(dto.modeDemo) ?? false;

    let agentRunId: string | null = null;
    if (this.prisma.agentRun?.create) {
      try {
        const agentRun = await this.prisma.agentRun.create({
          data: {
            warungId: effectiveWarungId,
            penggunaId: actor.id,
            tujuan: 'EVALUASI_HARIAN',
            pemicu: isDemo ? `demo:evaluasi:${dto.tanggal}` : `evaluasi:${dto.tanggal}`,
            simulasi: isDemo,
            status: 'BERJALAN',
          },
        });
        agentRunId = agentRun.id;
      } catch (err) {
        const isUnique =
          typeof err === 'object' &&
          err !== null &&
          'code' in err &&
          (err as { code?: string }).code === 'P2002';
        if (isUnique) {
          throw new DomainException(
            'RUN_AKTIF',
            'Masih ada run agen yang sedang berjalan untuk warung ini',
          );
        }
        throw err;
      }
    }

    if (agentRunId && this.runEventService) {
      await this.runEventService.emit(agentRunId, 'run.mulai', {
        runId: agentRunId,
        mulai: new Date().toISOString(),
        simulasi: isDemo,
        ...(dto.sourceAgentRunId
          ? { sourceAgentRunId: dto.sourceAgentRunId }
          : {}),
        ...(dto.catatanPemilik
          ? { catatanPemilik: dto.catatanPemilik }
          : {}),
      });
    }

    let createdEvaluasiId: string | null = null;
    try {
      const sourceAgentPlans = await this.resolveMenuPlansFromAgentRun({
        sourceAgentRunId: dto.sourceAgentRunId,
        tanggal: dto.tanggal,
        warungId: effectiveWarungId,
      });

      const mh = await this.prisma.menuHarian.findFirst({
        where: {
          tanggal: tanggalDate,
          ...(effectiveWarungId ? { warungId: effectiveWarungId } : {}),
        },
        include: { items: { include: { menu: true } } },
      });

      const menuPlans =
        sourceAgentPlans.length > 0
          ? sourceAgentPlans
          : mh && mh.items.length > 0
            ? mh.items.map((i) => ({
                menu: i.menu,
                disiapkan: i.targetPorsi,
              }))
            : (
                await this.prisma.menu.findMany({
                  where: {
                    aktif: true,
                    ...(effectiveWarungId ? { warungId: effectiveWarungId } : {}),
                  },
                  orderBy: { nama: 'asc' },
                  take: 5,
                })
              ).map((m) => ({
                menu: m,
                disiapkan: m.targetPorsiBerikut ?? m.jumlahPorsiResep,
              }));

      const evaluasi = await this.prisma.evaluasiHarian.upsert({
        where: {
          warungId_tanggal: {
            warungId: effectiveWarungId ?? randomUUID(),
            tanggal: tanggalDate,
          },
        },
        create: {
          warungId: effectiveWarungId,
          tanggal: tanggalDate,
          tipeHari,
          status: StatusEvaluasi.BERJALAN,
          pemicu: dto.pemicu,
          runId: agentRunId,
          ronde: 0,
          simulasi: isDemo,
        },
        update: {
          tipeHari,
          status: StatusEvaluasi.BERJALAN,
          pemicu: dto.pemicu,
          runId: agentRunId,
          ronde: 0,
          simulasi: isDemo,
          versi: { increment: 1 },
        },
      });
      createdEvaluasiId = evaluasi.id;

      // FR-DAT-02: check recorded sales mutations linked to this daily menu if present
      const hasRecordedSales =
        mh && this.prisma.mutasiStok?.count
          ? (await this.prisma.mutasiStok.count({
              where: { menuHarianId: mh.id, tipe: TipeMutasiStok.pakai },
            })) > 0
          : false;

      for (const plan of menuPlans) {
        await this.prisma.evaluasiItem.upsert({
          where: {
            evaluasiId_menuId: {
              evaluasiId: evaluasi.id,
              menuId: plan.menu.id,
            },
          },
          create: {
            evaluasiId: evaluasi.id,
            menuId: plan.menu.id,
            porsiDisiapkan: plan.disiapkan,
            porsiTerjual: 0,
            porsiSisa: plan.disiapkan,
            sellThroughPersen: 0,
            kehabisan: false,
            pemintaTakTerlayani: 0,
          },
          update: {},
        });
      }

      const t0 = Date.now();
      const { gaps, ctx } = await this.cariCelahData(evaluasi.id, {
        jamBuka,
        jamTutup,
        ronde: 1,
        hasRecordedSales,
      });

      if (agentRunId && this.evaluasiAgent) {
        await this.evaluasiAgent.logToolExecution({
          runId: agentRunId,
          namaTool: 'cari_celah_data',
          urutan: 1,
          risiko: 'R0',
          label: 'Memeriksa celah data penjualan & operasional harian',
          input: { evaluasiId: evaluasi.id, ronde: 1 },
          output: { jumlahCelah: gaps.length, kode: gaps.map((g) => g.kode) },
          status: 'sukses',
          durasiMs: Date.now() - t0,
          hasilRingkas: `Ditemukan ${gaps.length} celah data`,
        });
      }

      const r1Gaps = gaps.filter((g) => g.rondeDisarankan === 1);
      const chosenGaps = r1Gaps.length > 0 ? gaps : gaps;

      let sesiId: string | null = null;
      if (chosenGaps.length > 0) {
        const tQ = Date.now();
        let proposedQuestions: PertanyaanItem[];

        if (this.evaluasiAgent) {
          const res = await this.evaluasiAgent.proposeQuestionnaire({
            runId: agentRunId,
            warungId: effectiveWarungId,
            evaluasiId: evaluasi.id,
            tanggal: dto.tanggal,
            ronde: 1,
            gaps: chosenGaps,
            ctx,
            catatanKonteks: dto.catatanPemilik ? [dto.catatanPemilik] : undefined,
            modeDemo: dto.modeDemo,
          });
          proposedQuestions = res.questions as unknown as PertanyaanItem[];
          await this.evaluasiAgent.logToolExecution({
            runId: agentRunId,
            namaTool: 'tanya_pemilik',
            urutan: 2,
            risiko: 'R1',
            label: 'Menyusun kuesioner adaptif Ronde 1',
            input: { ronde: 1, jumlahCelah: chosenGaps.length },
            output: {
              jumlahPertanyaan: proposedQuestions.length,
              usedFallback: res.usedFallback,
              simulasi: res.simulasi,
            },
            status: 'sukses',
            durasiMs: Date.now() - tQ,
            hasilRingkas: `${proposedQuestions.length} pertanyaan siap dijawab`,
          });
        } else {
          proposedQuestions = buildDeterministicFallbackQuestions(chosenGaps, {
            ...ctx,
            tanggal: dto.tanggal,
            maxQuestions: 5,
          }) as unknown as PertanyaanItem[];
        }

        const validated =
          this.kuesionerService.validateQuestions(proposedQuestions);
        const sesi = await this.prisma.sesiPertanyaan.create({
          data: {
            evaluasiId: evaluasi.id,
            runId: agentRunId,
            ronde: 1,
            maksRonde: 2,
            status: StatusSesiPertanyaan.DIAJUKAN,
            pertanyaanJson: validated as unknown as Prisma.InputJsonValue,
            drafJson: {} as Prisma.InputJsonValue,
            kedaluwarsaPada: new Date(Date.now() + 24 * 60 * 60 * 1000),
          },
        });
        sesiId = sesi.id;

        await this.prisma.evaluasiHarian.update({
          where: { id: evaluasi.id },
          data: {
            status: StatusEvaluasi.MENUNGGU_JAWABAN,
            ronde: 1,
            versi: { increment: 1 },
          },
        });

        if (agentRunId && this.prisma.agentRun?.update) {
          await this.prisma.agentRun.update({
            where: { id: agentRunId },
            data: { status: 'MENUNGGU_JAWABAN' },
          });
        }

        if (agentRunId && this.runEventService) {
          await this.runEventService.emit(agentRunId, 'pertanyaan.diajukan', {
            sesiId: sesi.id,
            ronde: 1,
            maksRonde: 2,
            jumlah: validated.length,
          });
          await this.runEventService.emit(agentRunId, 'run.akhir', {
            status: 'MENUNGGU_JAWABAN',
            simulasi: isDemo,
          });
        }
      } else {
        await this.computeSuggestionsForEvaluation(evaluasi.id, {
          runId: agentRunId,
          modeDemo: dto.modeDemo,
        });
      }

      return {
        evaluasiId: evaluasi.id,
        runId: agentRunId,
        sesiAktifId: sesiId,
        status: sesiId ? StatusEvaluasi.MENUNGGU_JAWABAN : StatusEvaluasi.SELESAI,
        simulasi: isDemo,
      };
    } catch (err) {
      await this.markEvaluationFailedSafely({
        runId: agentRunId,
        evaluasiId: createdEvaluasiId,
        message: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  }

  async getActiveEvaluation(actor: {
    id: string;
    role: PeranPengguna;
    warungId?: string | null;
  }) {
    await this.cleanupStaleRuns(actor.warungId ?? null);

    const active = await this.prisma.evaluasiHarian.findFirst({
      where: {
        ...(actor.warungId ? { warungId: actor.warungId } : {}),
        status: {
          in: [StatusEvaluasi.BERJALAN, StatusEvaluasi.MENUNGGU_JAWABAN],
        },
      },
      orderBy: { dibuatPada: 'desc' },
      include: {
        items: { include: { menu: true } },
        saran: { include: { menu: true } },
        sesi: { orderBy: { ronde: 'desc' }, take: 1 },
      },
    });

    if (!active) {
      return {
        evaluasi: null,
        sesiAktif: null,
        waktuServer: new Date().toISOString(),
      };
    }

    const latestSesi = active.sesi[0] ?? null;
    let sesiAktif: unknown = null;
    if (latestSesi && latestSesi.status === StatusSesiPertanyaan.DIAJUKAN) {
      try {
        sesiAktif = await this.kuesionerService.getSession(
          latestSesi.id,
          actor.role,
          actor.warungId,
        );
      } catch {
        sesiAktif = null;
      }
    }

    return {
      evaluasi: active,
      sesiAktif,
      waktuServer: new Date().toISOString(),
    };
  }

  listEvaluations(limit = 14, warungId?: string | null) {
    return this.prisma.evaluasiHarian.findMany({
      take: Math.min(limit, 60),
      where: warungId ? { warungId } : undefined,
      orderBy: { tanggal: 'desc' },
      include: {
        items: { include: { menu: true } },
        saran: true,
        sesi: { orderBy: { ronde: 'desc' }, take: 1 },
      },
    });
  }

  async getEvaluation(id: string, warungId?: string | null) {
    const ev = await this.prisma.evaluasiHarian.findUnique({
      where: { id },
      include: {
        items: { include: { menu: true } },
        saran: { include: { menu: true } },
        sesi: { orderBy: { ronde: 'desc' } },
      },
    });
    if (!ev) {
      throw new DomainException('NOT_FOUND', 'Evaluasi tidak ditemukan');
    }
    if (warungId && ev.warungId && ev.warungId !== warungId) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Akses ditolak: evaluasi bukan milik warung Anda',
      );
    }
    return ev;
  }

  async answerEvaluationSession(
    sesiId: string,
    dto: JawabSesiDto,
    actor: { id: string; role: PeranPengguna; warungId?: string | null },
  ) {
    const sesi = await this.prisma.sesiPertanyaan.findUnique({
      where: { id: sesiId },
    });
    if (!sesi || !sesi.evaluasiId) {
      throw new DomainException(
        'NOT_FOUND',
        'Sesi pertanyaan evaluasi tidak ditemukan',
      );
    }
    if (
      sesi.status === StatusSesiPertanyaan.KEDALUWARSA ||
      sesi.kedaluwarsaPada <= new Date()
    ) {
      throw new DomainException(
        'SESI_KEDALUWARSA',
        'Sesi pertanyaan evaluasi sudah kedaluwarsa',
      );
    }
    if (sesi.status !== StatusSesiPertanyaan.DIAJUKAN) {
      throw new DomainException('STATE_CONFLICT', `Sesi sudah ${sesi.status}`);
    }
    if (
      dto.versi !== undefined &&
      sesi.versi !== undefined &&
      sesi.versi !== dto.versi
    ) {
      throw new DomainException(
        'VERSION_CONFLICT',
        'Versi sesi kuesioner tidak cocok',
      );
    }

    const evaluasi = await this.prisma.evaluasiHarian.findUnique({
      where: { id: sesi.evaluasiId },
      include: { warung: true },
    });
    if (!evaluasi) {
      throw new DomainException('NOT_FOUND', 'Evaluasi tidak ditemukan');
    }
    if (
      actor.warungId &&
      evaluasi.warungId &&
      evaluasi.warungId !== actor.warungId
    ) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Akses ditolak: sesi evaluasi bukan milik warung Anda',
      );
    }

    const jamBuka = evaluasi.warung?.jamBuka ?? '08:00';
    const jamTutup = evaluasi.warung?.jamTutup ?? '20:00';
    const questions = sesi.pertanyaanJson as unknown as PertanyaanItem[];
    const qMap = new Map(questions.map((q) => [q.id, q]));
    const normalized = normalizeJawabanItems(dto.jawaban);

    for (const ans of normalized) {
      const q = qMap.get(ans.pertanyaanId);
      if (!q) {
        throw new DomainException(
          'JAWABAN_TIDAK_VALID',
          `Pertanyaan '${ans.pertanyaanId}' tidak ada di sesi ini`,
        );
      }
      if (q.peran === 'PEMILIK' && actor.role !== PeranPengguna.pemilik) {
        throw new DomainException(
          'FORBIDDEN_ROLE',
          'Staf tidak boleh menjawab pertanyaan PEMILIK',
        );
      }
      if (ans.status === 'DIJAWAB') {
        this.kuesionerService.validateAnswerValue(q, ans.nilai);
      }
    }

    const catatanKonteks: string[] = [];

    await this.prisma.$transaction(async (tx) => {
      for (const ans of normalized) {
        const q = qMap.get(ans.pertanyaanId)!;
        const cleanNilai =
          ans.status === 'DIJAWAB'
            ? this.kuesionerService.validateAnswerValue(q, ans.nilai)
            : null;

        if (q.kode === 'CATATAN' && typeof cleanNilai === 'string') {
          const sanitized = sanitizeFreeTextAnswer(cleanNilai);
          catatanKonteks.push(sanitized.cleanText);
        }

        await tx.jawabanPertanyaan.upsert({
          where: {
            sesiId_pertanyaanId: {
              sesiId: sesi.id,
              pertanyaanId: ans.pertanyaanId,
            },
          },
          create: {
            sesiId: sesi.id,
            pertanyaanId: ans.pertanyaanId,
            kode: q.kode as KodePertanyaan,
            status: ans.status,
            nilaiJson:
              cleanNilai === null
                ? Prisma.JsonNull
                : (cleanNilai as Prisma.InputJsonValue),
            dijawabOleh: actor.id,
          },
          update: {
            status: ans.status,
            nilaiJson:
              cleanNilai === null
                ? Prisma.JsonNull
                : (cleanNilai as Prisma.InputJsonValue),
            dijawabOleh: actor.id,
          },
        });

        // TIDAK_TAHU & LEWATI do not overwrite operational signals
        if (ans.status !== 'DIJAWAB' || cleanNilai === null || !q.resepId) {
          continue;
        }

        const item = await tx.evaluasiItem.findUnique({
          where: {
            evaluasiId_menuId: {
              evaluasiId: evaluasi.id,
              menuId: q.resepId,
            },
          },
        });
        if (!item) continue;

        if (q.kode === 'PORSI_SISA' && typeof cleanNilai === 'number') {
          const sisa = Math.max(
            0,
            Math.min(item.porsiDisiapkan, Math.round(cleanNilai)),
          );
          const terjual = item.porsiDisiapkan - sisa;
          const sellThrough =
            item.porsiDisiapkan > 0
              ? roundHalfUpDecimals((terjual / item.porsiDisiapkan) * 100, 2)
              : 0;
          await tx.evaluasiItem.update({
            where: { id: item.id },
            data: {
              porsiSisa: sisa,
              porsiTerjual: terjual,
              sellThroughPersen: sellThrough,
              kehabisan: sisa === 0 ? true : item.kehabisan,
            },
          });
        } else if (q.kode === 'KEHABISAN' && typeof cleanNilai === 'boolean') {
          await tx.evaluasiItem.update({
            where: { id: item.id },
            data: { kehabisan: cleanNilai },
          });
        } else if (q.kode === 'JAM_HABIS' && typeof cleanNilai === 'string') {
          const f = computeSellOutSpeedPure(cleanNilai, jamBuka, jamTutup);
          await tx.evaluasiItem.update({
            where: { id: item.id },
            data: {
              jamHabis: cleanNilai,
              kecepatanHabis: f,
              kehabisan: true,
            },
          });
        } else if (
          q.kode === 'PEMINTA_TAK_TERLAYANI' &&
          typeof cleanNilai === 'number'
        ) {
          await tx.evaluasiItem.update({
            where: { id: item.id },
            data: { pemintaTakTerlayani: Math.max(0, Math.round(cleanNilai)) },
          });
        } else if (
          q.kode === 'KELUHAN_HARGA' &&
          typeof cleanNilai === 'string'
        ) {
          await tx.evaluasiItem.update({
            where: { id: item.id },
            data: { keluhanHarga: cleanNilai as KeluhanHarga },
          });
        } else if (
          q.kode === 'KENDALA_TAMBAH' &&
          typeof cleanNilai === 'string'
        ) {
          await tx.evaluasiItem.update({
            where: { id: item.id },
            data: { kendalaTambah: cleanNilai as KendalaTambah },
          });
        }
      }

      const allSkipped = normalized.every((n) => n.status === 'LEWATI');
      await tx.sesiPertanyaan.update({
        where: { id: sesi.id },
        data: {
          status: allSkipped
            ? StatusSesiPertanyaan.DILEWATI
            : StatusSesiPertanyaan.DIJAWAB,
          versi: { increment: 1 },
        },
      });

      if (this.auditService) {
        await this.auditService.append(
          {
            warungId: evaluasi.warungId,
            actorType: 'user',
            actorId: actor.id,
            runId: evaluasi.runId,
            aksi: 'evaluasi.kuesioner_dijawab',
            entitas: 'sesi_pertanyaan',
            entitasId: sesi.id,
            detail: {
              ronde: sesi.ronde,
              dijawabCount: normalized.filter((n) => n.status === 'DIJAWAB').length,
              tidakTahuCount: normalized.filter((n) => n.status === 'TIDAK_TAHU').length,
              lewatiCount: normalized.filter((n) => n.status === 'LEWATI').length,
            },
          },
          tx,
        );
      }
    });

    const maksRonde = sesi.maksRonde ?? 2;
    const activeRunId = evaluasi.runId ?? sesi.runId ?? null;

    // Multi-round follow-up check (SRS-02 FR-PTN-05 / FR-PTN-07)
    if (sesi.ronde < maksRonde) {
      const answeredCodesByMenu = new Map<string, Set<string>>();
      for (const ans of normalized) {
        const q = qMap.get(ans.pertanyaanId);
        if (!q || !q.resepId) continue;
        const set = answeredCodesByMenu.get(q.resepId) ?? new Set<string>();
        set.add(q.kode);
        answeredCodesByMenu.set(q.resepId, set);
      }

      const { gaps: r2Gaps, ctx } = await this.cariCelahData(evaluasi.id, {
        jamBuka,
        jamTutup,
        ronde: 2,
        answeredCodesByMenu,
      });

      if (r2Gaps.length > 0) {
        const tanggalStr = formatDateOnly(evaluasi.tanggal);
        const proposed = this.evaluasiAgent
          ? (
              await this.evaluasiAgent.proposeQuestionnaire({
                runId: activeRunId,
                warungId: evaluasi.warungId,
                evaluasiId: evaluasi.id,
                tanggal: tanggalStr,
                ronde: 2,
                gaps: r2Gaps,
                ctx,
                catatanKonteks,
                modeDemo: evaluasi.simulasi,
              })
            ).questions
          : buildDeterministicFallbackQuestions(r2Gaps, {
              ...ctx,
              tanggal: tanggalStr,
              maxQuestions: 5,
            });

        if (proposed.length > 0) {
          const validated = this.kuesionerService.validateQuestions(
            proposed as unknown as PertanyaanItem[],
          );
          const nextSesi = await this.prisma.sesiPertanyaan.create({
            data: {
              evaluasiId: evaluasi.id,
              runId: activeRunId,
              ronde: sesi.ronde + 1,
              maksRonde,
              status: StatusSesiPertanyaan.DIAJUKAN,
              pertanyaanJson: validated as unknown as Prisma.InputJsonValue,
              drafJson: {} as Prisma.InputJsonValue,
              kedaluwarsaPada: new Date(Date.now() + 24 * 60 * 60 * 1000),
            },
          });

          await this.prisma.evaluasiHarian.update({
            where: { id: evaluasi.id },
            data: {
              ronde: sesi.ronde + 1,
              status: StatusEvaluasi.MENUNGGU_JAWABAN,
              versi: { increment: 1 },
            },
          });

          if (activeRunId && this.runEventService) {
            await this.runEventService.emit(activeRunId, 'pertanyaan.diajukan', {
              sesiId: nextSesi.id,
              ronde: nextSesi.ronde,
              maksRonde,
              jumlah: validated.length,
            });
            await this.runEventService.emit(activeRunId, 'run.akhir', {
              status: 'MENUNGGU_JAWABAN',
              simulasi: evaluasi.simulasi ?? false,
            });
          }

          const [evalDetail, nextSesiPayload] = await Promise.all([
            this.getEvaluation(evaluasi.id, actor.warungId),
            this.kuesionerService
              .getSession(nextSesi.id, actor.role, actor.warungId)
              .catch(() => null),
          ]);
          return {
            ...evalDetail,
            sesiAktif: nextSesiPayload,
          };
        }
      }
    }

    if (activeRunId && this.prisma.agentRun?.update) {
      await this.prisma.agentRun.update({
        where: { id: activeRunId },
        data: { status: 'BERJALAN' },
      });
    }

    try {
      await this.computeSuggestionsForEvaluation(evaluasi.id, {
        runId: activeRunId,
        modeDemo: evaluasi.simulasi,
        catatanKonteks,
      });
      return {
        ...(await this.getEvaluation(evaluasi.id, actor.warungId)),
        sesiAktif: null,
      };
    } catch (err) {
      await this.markEvaluationFailedSafely({
        runId: activeRunId,
        evaluasiId: evaluasi.id,
        message: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  }

  /**
   * R0 Cari celah data (FR-PTN-07)
   */
  async cariCelahData(
    evaluasiId: string,
    opts: {
      jamBuka: string;
      jamTutup: string;
      ronde: 1 | 2;
      hasRecordedSales?: boolean;
      answeredCodesByMenu?: Map<string, Set<string>>;
    },
  ): Promise<{ gaps: EvaluationGap[]; ctx: CatalogHydrationContext }> {
    const items = await this.prisma.evaluasiItem.findMany({
      where: { evaluasiId },
      include: { menu: true },
      orderBy: { menu: { nama: 'asc' } },
    });

    const itemsByMenuId = new Map<
      string,
      { menuId: string; namaMenu: string; porsiDisiapkan: number }
    >();
    const gaps: EvaluationGap[] = [];

    for (const item of items) {
      itemsByMenuId.set(item.menuId, {
        menuId: item.menuId,
        namaMenu: item.menu.nama,
        porsiDisiapkan: item.porsiDisiapkan,
      });

      const alreadyAsked = opts.answeredCodesByMenu?.get(item.menuId);

      if (opts.ronde === 1) {
        if (
          !opts.hasRecordedSales &&
          item.porsiTerjual === 0 &&
          item.porsiSisa === item.porsiDisiapkan &&
          !alreadyAsked?.has('PORSI_SISA')
        ) {
          gaps.push({
            kode: 'PORSI_SISA',
            resepId: item.menuId,
            namaMenu: item.menu.nama,
            porsiDisiapkan: item.porsiDisiapkan,
            rondeDisarankan: 1,
          });
        }
        if (item.pemintaTakTerlayani === 0 && !alreadyAsked?.has('PEMINTA_TAK_TERLAYANI')) {
          gaps.push({
            kode: 'PEMINTA_TAK_TERLAYANI',
            resepId: item.menuId,
            namaMenu: item.menu.nama,
            porsiDisiapkan: item.porsiDisiapkan,
            rondeDisarankan: 1,
          });
        }
        if (!item.jamHabis && !alreadyAsked?.has('JAM_HABIS')) {
          gaps.push({
            kode: 'JAM_HABIS',
            resepId: item.menuId,
            namaMenu: item.menu.nama,
            porsiDisiapkan: item.porsiDisiapkan,
            rondeDisarankan: 1,
          });
        }
        if (!item.kendalaTambah && !alreadyAsked?.has('KENDALA_TAMBAH')) {
          gaps.push({
            kode: 'KENDALA_TAMBAH',
            resepId: item.menuId,
            namaMenu: item.menu.nama,
            porsiDisiapkan: item.porsiDisiapkan,
            rondeDisarankan: 1,
          });
        }
        if (!item.keluhanHarga && !alreadyAsked?.has('KELUHAN_HARGA')) {
          gaps.push({
            kode: 'KELUHAN_HARGA',
            resepId: item.menuId,
            namaMenu: item.menu.nama,
            porsiDisiapkan: item.porsiDisiapkan,
            rondeDisarankan: 1,
          });
        }
      } else if (item.kehabisan) {
        if (!item.jamHabis && !alreadyAsked?.has('JAM_HABIS')) {
          gaps.push({
            kode: 'JAM_HABIS',
            resepId: item.menuId,
            namaMenu: item.menu.nama,
            porsiDisiapkan: item.porsiDisiapkan,
            rondeDisarankan: 2,
          });
        }
        if (item.pemintaTakTerlayani === 0 && !alreadyAsked?.has('PEMINTA_TAK_TERLAYANI')) {
          gaps.push({
            kode: 'PEMINTA_TAK_TERLAYANI',
            resepId: item.menuId,
            namaMenu: item.menu.nama,
            porsiDisiapkan: item.porsiDisiapkan,
            rondeDisarankan: 2,
          });
        }
        if (!item.kendalaTambah && !alreadyAsked?.has('KENDALA_TAMBAH')) {
          gaps.push({
            kode: 'KENDALA_TAMBAH',
            resepId: item.menuId,
            namaMenu: item.menu.nama,
            porsiDisiapkan: item.porsiDisiapkan,
            rondeDisarankan: 2,
          });
        }
        if (!item.keluhanHarga && !alreadyAsked?.has('KELUHAN_HARGA')) {
          gaps.push({
            kode: 'KELUHAN_HARGA',
            resepId: item.menuId,
            namaMenu: item.menu.nama,
            porsiDisiapkan: item.porsiDisiapkan,
            rondeDisarankan: 2,
          });
        }
      }
    }

    if (opts.ronde === 1) {
      const sisaGaps = gaps.filter((g) => g.kode === 'PORSI_SISA');
      const followGaps = gaps.filter((g) => g.kode !== 'PORSI_SISA');
      return {
        gaps: [...sisaGaps, ...followGaps],
        ctx: {
          jamBuka: opts.jamBuka,
          jamTutup: opts.jamTutup,
          itemsByMenuId,
        },
      };
    }

    return {
      gaps,
      ctx: {
        jamBuka: opts.jamBuka,
        jamTutup: opts.jamTutup,
        itemsByMenuId,
      },
    };
  }

  /**
   * Deterministic BE-01..BE-08 calculation across the 3..5 same-day-type window.
   */
  async computeSuggestionsForEvaluation(
    evaluasiId: string,
    opts?: {
      runId?: string | null;
      modeDemo?: boolean;
      catatanKonteks?: string[];
    },
  ) {
    const ev = await this.prisma.evaluasiHarian.findUnique({
      where: { id: evaluasiId },
      include: {
        warung: true,
        items: { include: { menu: true } },
      },
    });
    if (!ev) return;

    const runId = opts?.runId ?? ev.runId ?? null;
    const langkahPorsi = ev.warung?.langkahPorsi ?? 1;
    const bufferPersen = ev.warung?.bufferPersen ?? 10;
    const stepHargaRp = await this.pengaturan.get('step_harga_rp');
    const tanggalStr = formatDateOnly(ev.tanggal);

    let dataKurangCount = 0;
    let saranKuantitasCount = 0;
    let saranHargaCount = 0;
    let stepSeq = 3;
    const trackedNumbers: number[] = [];
    const createdSaranEvents: Array<{
      saranId: string;
      jenis: 'KUANTITAS' | 'HARGA';
      approvalId?: string;
    }> = [];

    await this.prisma.saranPenyesuaian.deleteMany({
      where: { evaluasiId: ev.id, status: StatusSaranPenyesuaian.DRAF },
    });

    for (const item of ev.items) {
      const tStart = Date.now();
      const historyRows = await this.prisma.evaluasiItem.findMany({
        where: {
          menuId: item.menuId,
          evaluasi: {
            ...(ev.warungId ? { warungId: ev.warungId } : {}),
            tipeHari: ev.tipeHari,
            tanggal: { lte: ev.tanggal },
          },
        },
        include: { evaluasi: { select: { tanggal: true } } },
        orderBy: { evaluasi: { tanggal: 'desc' } },
        take: 5,
      });

      if (historyRows.length < 3) {
        dataKurangCount += 1;
        continue;
      }

      const window: HistoryWindowRow[] = historyRows.map((h) => ({
        tanggal: formatDateOnly(h.evaluasi.tanggal),
        porsiDisiapkan: h.porsiDisiapkan,
        porsiTerjual: h.porsiTerjual,
        porsiSisa: h.porsiSisa,
        sellThroughPersen: Number(h.sellThroughPersen),
        kehabisan: h.kehabisan,
        jamHabis: h.jamHabis,
        kecepatanHabis:
          h.kecepatanHabis !== null ? Number(h.kecepatanHabis) : null,
        pemintaTakTerlayani: h.pemintaTakTerlayani,
        keluhanHarga: h.keluhanHarga as HistoryWindowRow['keluhanHarga'],
        kendalaTambah: h.kendalaTambah as HistoryWindowRow['kendalaTambah'],
      }));

      const prevSaran = await this.prisma.saranPenyesuaian.findFirst({
        where: {
          menuId: item.menuId,
          jenis: JenisSaranPenyesuaian.KUANTITAS,
          evaluasiId: { not: ev.id },
        },
        orderBy: { dibuatPada: 'desc' },
      });

      const qtyStep = stepSeq++;
      const qtyResult = calculateNextPortionsPure(window, {
        langkahPorsi,
        bufferPersen,
        kapasitasPorsi: item.menu.kapasitasPorsi,
        prevSaran: prevSaran
          ? {
              nilaiLama: Number(prevSaran.nilaiLama),
              nilaiBaru: Number(prevSaran.nilaiBaru),
            }
          : null,
        langkahMulai: qtyStep,
      });

      trackedNumbers.push(
        item.porsiDisiapkan,
        qtyResult.avgQ,
        qtyResult.avgSellThrough,
      );
      if (qtyResult.porsiBerikut !== null) {
        trackedNumbers.push(qtyResult.porsiBerikut);
      }

      if (runId && this.evaluasiAgent) {
        await this.evaluasiAgent.logToolExecution({
          runId,
          namaTool: 'hitung_porsi_berikut',
          urutan: qtyStep,
          risiko: 'R0',
          label: `Menghitung porsi berikut ${item.menu.nama} (BE-04)`,
          input: { menuId: item.menuId, hariSejenis: window.length },
          output: qtyResult,
          status: 'sukses',
          durasiMs: Date.now() - tStart,
          hasilRingkas: `Target ${qtyResult.porsiBerikut} porsi`,
        });
      }

      if (
        qtyResult.status === 'OK' &&
        qtyResult.porsiBerikut !== null &&
        qtyResult.porsiBerikut !== item.porsiDisiapkan
      ) {
        const createdQty = await this.prisma.saranPenyesuaian.create({
          data: {
            evaluasiId: ev.id,
            menuId: item.menuId,
            jenis: JenisSaranPenyesuaian.KUANTITAS,
            nilaiLama: item.porsiDisiapkan,
            nilaiBaru: qtyResult.porsiBerikut,
            satuan: 'PORSI',
            alasan: qtyResult.alasan,
            dasarJson: qtyResult.dasar as unknown as Prisma.InputJsonValue,
            status: StatusSaranPenyesuaian.DRAF,
          },
        });
        saranKuantitasCount += 1;
        createdSaranEvents.push({
          saranId: createdQty.id,
          jenis: 'KUANTITAS',
        });
      }

      // Price signal BE-06..08
      const fourteenDaysAgo = new Date(
        ev.tanggal.getTime() - 14 * 24 * 60 * 60 * 1000,
      );
      const sevenDaysAgo = new Date(
        ev.tanggal.getTime() - 7 * 24 * 60 * 60 * 1000,
      );

      const [recentPriceChange, recentPriceRejection] = await Promise.all([
        this.prisma.permintaanUbahHarga.findFirst({
          where: {
            menuId: item.menuId,
            status: StatusPermintaanUbahHarga.diterapkan,
            dibuatPada: { gte: fourteenDaysAgo },
          },
          select: { id: true },
        }),
        this.prisma.permintaanUbahHarga.findFirst({
          where: {
            menuId: item.menuId,
            status: StatusPermintaanUbahHarga.ditolak,
            dibuatPada: { gte: sevenDaysAgo },
          },
          select: { id: true },
        }),
      ]);

      let hppComplete = true;
      let hppPerPorsi: number | null = null;
      try {
        const [hppRes] = await this.hppService.hitung({
          menuIds: [item.menuId],
          persistSnapshot: false,
        });
        if (hppRes) {
          hppPerPorsi = hppRes.hpp;
        }
      } catch {
        hppComplete = false;
      }

      const hargaLama = Number(item.menu.hargaJual);
      const priceStep = stepSeq++;
      const priceSignal = evaluatePriceSignalPure(window, {
        hargaLama,
        stepHargaRp,
        hpp: hppPerPorsi,
        hargaAcuanPesaing: item.menu.hargaAcuanPesaing
          ? Number(item.menu.hargaAcuanPesaing)
          : null,
        hasRecentPriceChange: Boolean(recentPriceChange),
        hasRecentRejection: Boolean(recentPriceRejection),
        hppComplete,
        langkahMulai: priceStep,
      });

      if (runId && this.evaluasiAgent) {
        await this.evaluasiAgent.logToolExecution({
          runId,
          namaTool: 'hitung_sinyal_harga',
          urutan: priceStep,
          risiko: 'R0',
          label: `Menghitung sinyal harga ${item.menu.nama} (BE-06..07)`,
          input: { menuId: item.menuId, hargaLama },
          output: priceSignal,
          status: 'sukses',
          durasiMs: Date.now() - tStart,
          hasilRingkas: `Sinyal ${priceSignal.kekuatan}`,
        });
      }

      if (priceSignal.kekuatan !== 'TIDAK_ADA' && priceSignal.hargaBaru) {
        const hargaBaru = priceSignal.hargaBaru;
        const marginBaruPct =
          priceSignal.marginBaruPersen ??
          (hppPerPorsi !== null && hargaBaru > 0
            ? roundHalfUpDecimals(((hargaBaru - hppPerPorsi) / hargaBaru) * 100, 2)
            : 0);

        trackedNumbers.push(hargaLama, hargaBaru, marginBaruPct);

        const createdHarga = await this.prisma.$transaction(async (tx) => {
          const perm = await tx.permintaanUbahHarga.create({
            data: {
              menuId: item.menuId,
              hargaLama,
              hargaBaru,
              marginBaruPct,
              alasan: priceSignal.alasan,
              status: StatusPermintaanUbahHarga.menunggu_approval,
            },
          });

          const approval = await this.approvalService.requestApprovalInTx(tx, {
            warungId: ev.warungId ?? null,
            jenis: JenisApproval.ubah_harga,
            targetTipe: 'permintaan_ubah_harga',
            targetId: perm.id,
            payload: {
              permintaanId: perm.id,
              menuId: item.menuId,
              hargaLama,
              hargaBaru,
            },
          });

          return tx.saranPenyesuaian.create({
            data: {
              evaluasiId: ev.id,
              menuId: item.menuId,
              jenis: JenisSaranPenyesuaian.HARGA,
              nilaiLama: hargaLama,
              nilaiBaru: hargaBaru,
              satuan: 'RUPIAH',
              kekuatan: priceSignal.kekuatan,
              alasan: priceSignal.alasan,
              dasarJson: priceSignal.dasar as unknown as Prisma.InputJsonValue,
              peringatan: [
                'Usulan berasal dari sinyal penjualan, bukan bukti elastisitas harga; dampak akan dipantau 5 hari sejenis.',
              ] as unknown as Prisma.InputJsonValue,
              status: StatusSaranPenyesuaian.MENUNGGU_APPROVAL,
              approvalId: approval.id,
            },
          });
        });

        saranHargaCount += 1;
        createdSaranEvents.push({
          saranId: createdHarga.id,
          jenis: 'HARGA',
          approvalId: createdHarga.approvalId ?? undefined,
        });
      }
    }

    const finalEvalStatus =
      dataKurangCount === ev.items.length || (ev.items.length > 0 && dataKurangCount > 0 && saranKuantitasCount === 0 && saranHargaCount === 0)
        ? StatusEvaluasi.DATA_KURANG
        : StatusEvaluasi.SELESAI;

    trackedNumbers.push(
      ev.items.length,
      saranKuantitasCount,
      saranHargaCount,
      dataKurangCount,
    );

    const ringkasan: RingkasanRun | undefined = this.evaluasiAgent
      ? await this.evaluasiAgent.generateNarrativeSummary({
          runId,
          warungId: ev.warungId,
          evaluasiId: ev.id,
          tanggal: tanggalStr,
          totalMenu: ev.items.length,
          saranKuantitasCount,
          saranHargaCount,
          dataKurangCount,
          trackedNumbers,
          catatanKonteks: opts?.catatanKonteks,
          modeDemo: opts?.modeDemo ?? ev.simulasi,
        })
      : undefined;

    await this.prisma.evaluasiHarian.update({
      where: { id: ev.id },
      data: {
        status: finalEvalStatus,
        ...(ringkasan ? { ringkasan: ringkasan.teks } : {}),
        versi: { increment: 1 },
      },
    });

    if (runId && this.prisma.agentRun?.update) {
      await this.prisma.agentRun.update({
        where: { id: runId },
        data: {
          status: finalEvalStatus,
          selesai: new Date(),
        },
      });
    }

    if (runId && this.runEventService) {
      await this.runEventService.emit(runId, 'evaluasi.diperbarui', {
        evaluasiId: ev.id,
      });
      for (const sEv of createdSaranEvents) {
        await this.runEventService.emit(runId, 'saran.dibuat', sEv);
      }
      await this.runEventService.emit(runId, 'run.akhir', {
        status: finalEvalStatus,
        ringkasan,
        simulasi: ev.simulasi ?? false,
      });
    }
  }

  calculateNextPortions(
    window: HistoryWindowRow[],
    opts: {
      langkahPorsi: number;
      bufferPersen: number;
      kapasitasPorsi?: number | null;
      prevSaran?: { nilaiLama: number; nilaiBaru: number } | null;
    },
  ) {
    const res = calculateNextPortionsPure(window, opts);
    return {
      porsiBerikut: res.porsiBerikut ?? window[0]?.porsiDisiapkan ?? 1,
      alasan: res.alasan,
      dasar: {
        jumlahHari: window.length,
        avgQ: res.avgQ,
        avgSellThrough: res.avgSellThrough,
        dLast: res.dLast ?? 0,
        minBound: res.minBound,
        maxBound: res.maxBound,
      },
    };
  }

  evaluatePriceSignal(
    window: HistoryWindowRow[],
    opts: {
      hargaLama: number;
      stepHargaRp: number;
      hpp?: number | null;
      hargaAcuanPesaing?: number | null;
      hasRecentPriceChange: boolean;
      hasRecentRejection: boolean;
      hppComplete: boolean;
    },
  ) {
    return evaluatePriceSignalPure(window, opts);
  }

  /**
   * BE-09: Post-price-change monitoring after 5 same-type days (with matching tipeHari filter!).
   */
  async evaluatePostPriceImpact(menuId: string) {
    const monitor = await this.prisma.pemantauanHarga.findFirst({
      where: { menuId, status: 'DIPANTAU' },
      include: { menu: { select: { warungId: true } } },
      orderBy: { dibuatPada: 'desc' },
    });
    if (!monitor) return null;

    const holidayRow = this.prisma.hariLibur?.findUnique
      ? await this.prisma.hariLibur.findUnique({
          where: { tanggal: monitor.mulaiTanggal },
          select: { tanggal: true },
        })
      : null;
    const startStr = formatDateOnly(monitor.mulaiTanggal);
    const monitorTipeHari = resolveTipeHari(
      startStr,
      holidayRow ? new Set([startStr]) : undefined,
    ) as TipeHariEvaluasi;

    const afterItems = await this.prisma.evaluasiItem.findMany({
      where: {
        menuId,
        evaluasi: {
          tipeHari: monitorTipeHari,
          tanggal: { gt: monitor.mulaiTanggal },
        },
      },
      include: { evaluasi: true },
      orderBy: { evaluasi: { tanggal: 'asc' } },
      take: 5,
    });

    const impact = evaluatePostPriceImpactPure(
      Number(monitor.avgTerjualSebelum),
      afterItems.map((i) => ({
        porsiTerjual: i.porsiTerjual,
        sellThroughPersen: Number(i.sellThroughPersen),
      })),
    );

    if (impact.status === 'BELUM_CUKUP') {
      return null;
    }

    const shouldRevert = impact.status === 'USUL_TURUN';
    await this.prisma.pemantauanHarga.update({
      where: { id: monitor.id },
      data: {
        avgTerjualSesudah: impact.avgTerjualSesudah,
        status: impact.status,
        catatan: impact.alasan,
      },
    });

    if (shouldRevert) {
      return this.prisma.$transaction(async (tx) => {
        const perm = await tx.permintaanUbahHarga.create({
          data: {
            menuId,
            hargaLama: monitor.hargaBaru,
            hargaBaru: monitor.hargaLama,
            marginBaruPct: 0,
            alasan: impact.alasan,
            status: StatusPermintaanUbahHarga.menunggu_approval,
          },
        });
        const approval = await this.approvalService.requestApprovalInTx(tx, {
          warungId: monitor.menu?.warungId ?? null,
          jenis: JenisApproval.ubah_harga,
          targetTipe: 'permintaan_ubah_harga',
          targetId: perm.id,
          payload: {
            permintaanId: perm.id,
            menuId,
            hargaLama: Number(monitor.hargaBaru),
            hargaBaru: Number(monitor.hargaLama),
          },
        });
        return { reverted: true, approvalId: approval.id };
      });
    }

    return { reverted: false };
  }

  async terapkanSaran(
    saranId: string,
    actorId: string,
    warungId?: string | null,
  ) {
    const saran = await this.prisma.saranPenyesuaian.findUnique({
      where: { id: saranId },
      include: { evaluasi: { select: { warungId: true } } },
    });
    if (!saran) {
      throw new DomainException('NOT_FOUND', 'Saran penyesuaian tidak ditemukan');
    }
    if (
      warungId &&
      saran.evaluasi?.warungId &&
      saran.evaluasi.warungId !== warungId
    ) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Akses ditolak: saran bukan milik warung Anda',
      );
    }
    if (saran.jenis !== JenisSaranPenyesuaian.KUANTITAS) {
      throw new DomainException(
        'STATE_CONFLICT',
        'Saran HARGA hanya dapat diterapkan melalui Approval Center',
      );
    }
    if (saran.status !== StatusSaranPenyesuaian.DRAF) {
      throw new DomainException(
        'STATE_CONFLICT',
        `Saran sudah berstatus ${saran.status}`,
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const updatedSaran = await tx.saranPenyesuaian.update({
        where: { id: saran.id },
        data: { status: StatusSaranPenyesuaian.DITERAPKAN },
      });

      const updatedMenu = await tx.menu.update({
        where: { id: saran.menuId },
        data: {
          targetPorsiBerikut: Math.round(Number(saran.nilaiBaru)),
          version: { increment: 1 },
        },
      });

      if (this.auditService) {
        await this.auditService.append(
          {
            warungId: saran.evaluasi?.warungId ?? warungId ?? null,
            actorType: 'user',
            actorId,
            aksi: 'evaluasi.saran_porsi_diterapkan',
            entitas: 'saran_penyesuaian',
            entitasId: saran.id,
            detail: {
              menuId: saran.menuId,
              nilaiLama: Number(saran.nilaiLama),
              nilaiBaru: Number(saran.nilaiBaru),
            },
          },
          tx,
        );
      }

      return { saran: updatedSaran, menu: updatedMenu };
    });
  }

  async abaikanSaran(
    saranId: string,
    actorId: string,
    warungId?: string | null,
  ) {
    const saran = await this.prisma.saranPenyesuaian.findUnique({
      where: { id: saranId },
      include: { evaluasi: { select: { warungId: true } } },
    });
    if (!saran) {
      throw new DomainException('NOT_FOUND', 'Saran penyesuaian tidak ditemukan');
    }
    if (
      warungId &&
      saran.evaluasi?.warungId &&
      saran.evaluasi.warungId !== warungId
    ) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Akses ditolak: saran bukan milik warung Anda',
      );
    }
    if (saran.status !== StatusSaranPenyesuaian.DRAF) {
      throw new DomainException(
        'STATE_CONFLICT',
        `Saran sudah berstatus ${saran.status}`,
      );
    }

    const updated = await this.prisma.saranPenyesuaian.update({
      where: { id: saran.id },
      data: { status: StatusSaranPenyesuaian.DIABAIKAN },
    });

    if (this.auditService) {
      await this.auditService.append({
        warungId: saran.evaluasi?.warungId ?? warungId ?? null,
        actorType: 'user',
        actorId,
        aksi: 'evaluasi.saran_diabaikan',
        entitas: 'saran_penyesuaian',
        entitasId: saran.id,
        detail: { menuId: saran.menuId },
      });
    }

    return updated;
  }

  async updateWarungEvalSettings(
    dto: UpdateWarungEvalSettingsDto,
    warungId?: string | null,
  ) {
    const warung = warungId
      ? await this.prisma.warung.findUnique({ where: { id: warungId } })
      : await this.prisma.warung.findFirst({ where: { aktif: true } });

    if (!warung) {
      throw new DomainException('NOT_FOUND', 'Warung tidak ditemukan');
    }

    const updated = await this.prisma.warung.update({
      where: { id: warung.id },
      data: {
        ...(dto.jamBuka !== undefined ? { jamBuka: dto.jamBuka } : {}),
        ...(dto.jamTutup !== undefined ? { jamTutup: dto.jamTutup } : {}),
        ...(dto.langkahPorsi !== undefined
          ? { langkahPorsi: dto.langkahPorsi }
          : {}),
        ...(dto.bufferPersen !== undefined
          ? { bufferPersen: dto.bufferPersen }
          : {}),
      },
    });

    if (
      this.agentMemory &&
      (dto.jamBuka !== undefined || dto.jamTutup !== undefined)
    ) {
      await this.agentMemory.syncWarungPreferences(updated.id, {
        jamBuka: updated.jamBuka,
        jamTutup: updated.jamTutup,
      });
    }

    return updated;
  }

  computeSellOutSpeed(
    jamHabis: string,
    jamBuka: string,
    jamTutup: string,
  ): number {
    return computeSellOutSpeedPure(jamHabis, jamBuka, jamTutup);
  }

  async listAgentPlanCandidates(warungId: string | null, limit = 15) {
    if (!this.prisma.agentRun?.findMany) {
      return [];
    }

    const runs = await this.prisma.agentRun.findMany({
      where: {
        tujuan: 'SUSUN_MENU',
        status: { in: ['selesai', 'menunggu_approval'] },
        ...(warungId ? { warungId } : {}),
      },
      orderBy: { mulai: 'desc' },
      take: Math.min(Math.max(limit, 1), 50),
      include: {
        events: {
          where: {
            event: { in: ['run.mulai', 'run.akhir', 'plan.diterapkan'] },
          },
          orderBy: { seq: 'desc' },
        },
        toolCalls: {
          where: {
            namaTool: {
              in: [
                'hitung_hpp_perencanaan',
                'buat_draf_resep',
                'simpan_rencana_menu',
              ],
            },
            status: 'sukses',
          },
          orderBy: { dibuatPada: 'desc' },
          take: 5,
        },
      },
    });

    const evals = this.prisma.evaluasiHarian?.findMany
      ? await this.prisma.evaluasiHarian
          .findMany({
            where: warungId ? { warungId } : undefined,
            orderBy: { dibuatPada: 'desc' },
            take: 30,
            select: { id: true, tanggal: true, status: true, runId: true },
          })
          .catch(() => [])
      : [];

    const evalByDate = new Map(
      evals.map((e) => [formatDateOnly(e.tanggal), e]),
    );

    return runs.map((r) => {
      const appliedEv = r.events.find((e) => e.event === 'plan.diterapkan');
      const endEv = r.events.find((e) => e.event === 'run.akhir');
      const startEv = r.events.find((e) => e.event === 'run.mulai');
      const appliedData = (appliedEv?.data ?? {}) as Record<string, unknown>;
      const endData = (endEv?.data ?? {}) as Record<string, unknown>;
      const startData = (startEv?.data ?? {}) as Record<string, unknown>;
      const hppData = (endData.hppPerencanaan ??
        r.toolCalls.find((tc) => tc.namaTool === 'hitung_hpp_perencanaan')
          ?.output ??
        {}) as Record<string, unknown>;

      const tanggal =
        (appliedData.tanggal as string | undefined) ??
        (endData.tanggal as string | undefined) ??
        (startData.tanggal as string | undefined) ??
        formatDateOnly(r.mulai);

      const linkedEval = evalByDate.get(tanggal);

      return {
        runId: r.id,
        tanggal,
        namaMenu:
          (appliedData.namaMenu as string | undefined) ??
          (hppData.namaMenu as string | undefined) ??
          r.pemicu,
        targetPorsi:
          (appliedData.targetPorsi as number | undefined) ??
          (hppData.targetPorsi as number | undefined) ??
          (startData.targetPorsi as number | undefined) ??
          null,
        hppPerPorsiRp:
          (appliedData.hppPerPorsiRp as number | undefined) ??
          (hppData.hppPerPorsiRp as number | undefined) ??
          null,
        hargaJualRp:
          (appliedData.hargaJualRp as number | undefined) ??
          (hppData.hargaJualDipakaiRp as number | undefined) ??
          null,
        sudahDiterapkan: Boolean(appliedEv),
        menuHarianId: (appliedData.menuHarianId as string | undefined) ?? null,
        menuIds: Array.isArray(appliedData.menuIds)
          ? (appliedData.menuIds as string[])
          : typeof hppData.menuId === 'string'
            ? [hppData.menuId]
            : [],
        sudahDievaluasi: Boolean(linkedEval),
        evaluasiId: linkedEval?.id ?? null,
        statusEvaluasi: linkedEval?.status ?? null,
        mulai: r.mulai.toISOString(),
      };
    });
  }

  private async resolveMenuPlansFromAgentRun(params: {
    sourceAgentRunId?: string;
    tanggal: string;
    warungId: string | null;
  }) {
    if (!params.sourceAgentRunId || !this.prisma.agentRun?.findUnique) {
      return [];
    }

    const run = await this.prisma.agentRun.findUnique({
      where: { id: params.sourceAgentRunId },
      include: {
        events: {
          where: {
            event: { in: ['plan.diterapkan', 'run.akhir', 'run.mulai'] },
          },
          orderBy: { seq: 'desc' },
        },
      },
    });

    if (!run) {
      throw new DomainException(
        'NOT_FOUND',
        'Log agent run sumber rencana tidak ditemukan',
      );
    }
    if (run.warungId && params.warungId && run.warungId !== params.warungId) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Akses ditolak: log agent run bukan milik warung Anda',
      );
    }

    const appliedEv = run.events.find((e) => e.event === 'plan.diterapkan');
    const endEv = run.events.find((e) => e.event === 'run.akhir');
    const appliedData = (appliedEv?.data ?? {}) as Record<string, unknown>;
    const endData = (endEv?.data ?? {}) as Record<string, unknown>;
    const hppData = (endData.hppPerencanaan ?? {}) as Record<string, unknown>;

    const mhId = appliedData.menuHarianId as string | undefined;
    if (mhId && this.prisma.menuHarian?.findUnique) {
      const mh = await this.prisma.menuHarian
        .findUnique({
          where: { id: mhId },
          include: { items: { include: { menu: true } } },
        })
        .catch(() => null);
      if (mh && mh.items.length > 0) {
        return mh.items.map((i) => ({
          menu: i.menu,
          disiapkan: i.targetPorsi,
        }));
      }
    }

    const menuIds = Array.isArray(appliedData.menuIds)
      ? (appliedData.menuIds as string[])
      : typeof hppData.menuId === 'string'
        ? [hppData.menuId]
        : [];
    const targetPorsi =
      (appliedData.targetPorsi as number | undefined) ??
      (hppData.targetPorsi as number | undefined) ??
      20;

    if (menuIds.length > 0 && this.prisma.menu?.findMany) {
      const menus = await this.prisma.menu
        .findMany({
          where: { id: { in: menuIds } },
        })
        .catch(() => []);
      if (menus.length > 0) {
        return menus.map((m) => ({
          menu: m,
          disiapkan: m.targetPorsiBerikut ?? targetPorsi,
        }));
      }
    }

    return [];
  }

  /**
   * Auto-cleans stale runs so an old crash/timeout or expired session never
   * permanently blocks `POST /evaluasi` with 409 RUN_AKTIF.
   */
  private async cleanupStaleRuns(warungId: string | null): Promise<void> {
    if (!this.prisma.agentRun?.findMany) {
      return;
    }

    const activeRuns = await this.prisma.agentRun
      .findMany({
        where: {
          ...(warungId ? { warungId } : {}),
          status: {
            in: ['berjalan', 'menunggu_jawaban', 'BERJALAN', 'MENUNGGU_JAWABAN'],
          },
        },
        select: { id: true, status: true, mulai: true },
      })
      .catch(() => []);

    if (activeRuns.length === 0) return;

    const nowMs = Date.now();
    const staleRunningCutoffMs = 5 * 60 * 1000;

    for (const run of activeRuns) {
      const upperStatus = String(run.status).toUpperCase();
      let shouldExpire = false;

      if (upperStatus === 'BERJALAN') {
        const startedMs =
          run.mulai instanceof Date
            ? run.mulai.getTime()
            : new Date(run.mulai).getTime();
        if (Number.isFinite(startedMs) && nowMs - startedMs > staleRunningCutoffMs) {
          shouldExpire = true;
        }
      } else if (upperStatus === 'MENUNGGU_JAWABAN') {
        if (this.prisma.sesiPertanyaan?.findMany) {
          const openSessions = await this.prisma.sesiPertanyaan
            .findMany({
              where: { runId: run.id, status: StatusSesiPertanyaan.DIAJUKAN },
              select: { id: true, kedaluwarsaPada: true },
            })
            .catch(() => null);

          if (
            Array.isArray(openSessions) &&
            (openSessions.length === 0 ||
              openSessions.every((s) => s.kedaluwarsaPada.getTime() <= nowMs))
          ) {
            shouldExpire = true;
          }
        }
      }

      if (!shouldExpire) continue;

      if (this.prisma.sesiPertanyaan?.updateMany) {
        await this.prisma.sesiPertanyaan
          .updateMany({
            where: { runId: run.id, status: StatusSesiPertanyaan.DIAJUKAN },
            data: { status: StatusSesiPertanyaan.KEDALUWARSA },
          })
          .catch(() => undefined);
      }

      if (this.prisma.evaluasiHarian?.updateMany) {
        await this.prisma.evaluasiHarian
          .updateMany({
            where: {
              runId: run.id,
              status: {
                in: [StatusEvaluasi.BERJALAN, StatusEvaluasi.MENUNGGU_JAWABAN],
              },
            },
            data: {
              status: StatusEvaluasi.GAGAL,
              versi: { increment: 1 },
            },
          })
          .catch(() => undefined);
      }

      if (this.prisma.agentRun?.update) {
        await this.prisma.agentRun
          .update({
            where: { id: run.id },
            data: { status: 'dibatalkan', selesai: new Date() },
          })
          .catch(() => undefined);
      }
    }
  }

  private async markEvaluationFailedSafely(params: {
    runId: string | null;
    evaluasiId: string | null;
    message: string;
  }): Promise<void> {
    if (params.runId && this.prisma.sesiPertanyaan?.updateMany) {
      await this.prisma.sesiPertanyaan
        .updateMany({
          where: { runId: params.runId, status: StatusSesiPertanyaan.DIAJUKAN },
          data: { status: StatusSesiPertanyaan.KEDALUWARSA },
        })
        .catch(() => undefined);
    }
    if (params.evaluasiId && this.prisma.evaluasiHarian?.update) {
      await this.prisma.evaluasiHarian
        .update({
          where: { id: params.evaluasiId },
          data: {
            status: StatusEvaluasi.GAGAL,
            versi: { increment: 1 },
          },
        })
        .catch(() => undefined);
    }
    if (params.runId && this.prisma.agentRun?.update) {
      await this.prisma.agentRun
        .update({
          where: { id: params.runId },
          data: { status: 'GAGAL', selesai: new Date() },
        })
        .catch(() => undefined);
    }
    if (params.runId && this.runEventService) {
      await this.runEventService
        .emit(params.runId, 'run.gagal', {
          status: 'GAGAL',
          error: params.message,
        })
        .catch(() => undefined);
    }
  }
}
