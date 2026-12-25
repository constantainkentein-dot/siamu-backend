import { createStep, createWorkflow } from '@mastra/core/workflows';
import type { Agent, ToolsInput } from '@mastra/core/agent';
import { z } from 'zod';
import { DomainException } from '../../common/exceptions/domain.exception.js';
import { roundHalfUp } from '../../common/utils/math.util.js';
import type { SesiPertanyaan } from '../../contracts/kontrak-evaluasi.js';
import { PeranPengguna } from '../../generated/prisma/enums.js';
import { HargaService } from '../../harga/harga.service.js';
import { HppService } from '../../hpp/hpp.service.js';
import { KontenService } from '../../konten/konten.service.js';
import { MenuHarianService } from '../../menu-harian/menu-harian.service.js';
import { PengaturanService } from '../../pengaturan/pengaturan.service.js';
import { PesananService } from '../../pesanan/pesanan.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { RestockService } from '../../restock/restock.service.js';
import { StokService } from '../../stok/stok.service.js';
import {
  AgentMastraContext,
  AgentRunStatus,
  AgentRuntimeState,
  createAgentRuntimeState,
  createMastraRequestContext,
  detectPromptInjection,
  sanitizeUntrustedData,
} from '../agent.context.js';
import { PolicyEngineService } from '../policies/policy-engine.service.js';
import type { AgentMemoryService } from '../memory/agent-memory.service.js';
import { hasConfiguredLlmCredentials } from '../model/agent-model.factory.js';
import { MenuValidator } from '../validators/menu.validator.js';
import { NumberValidator } from '../validators/number.validator.js';

export const menuPlanningInputSchema = z.object({
  runId: z.string().uuid(),
  warungId: z.string().uuid().nullable().optional(),
  penggunaId: z.string().uuid(),
  peran: z.nativeEnum(PeranPengguna).default(PeranPengguna.pemilik),
  tanggal: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  tujuan: z.string().min(1).default('Susun menu besok'),
  targetPorsi: z.number().int().positive().optional(),
  catatan: z.string().max(1000).optional(),
  mode: z.enum(['llm', 'aturan']).default('llm'),
  interaktif: z.boolean().default(true),
  ronde: z.number().int().min(1).max(3).default(1),
  resumeContextPrompt: z.string().optional(),
  modeDemo: z.boolean().default(false),
  fallbackOnLlmError: z.boolean().default(true),
  maxSteps: z.number().int().min(1).max(25).default(25),
  maxDurationMs: z.number().int().min(1000).max(180_000).default(180_000),
});

export const menuPlanningOutputSchema = z.object({
  runId: z.string().uuid(),
  status: z.enum([
    'berjalan',
    'menunggu_jawaban',
    'menunggu_approval',
    'selesai',
    'gagal',
    'dibatasi',
    'dibatalkan',
  ]),
  usedFallback: z.boolean(),
  ringkasan: z.string(),
  menuHarianIds: z.array(z.string()),
  pesananIds: z.array(z.string()),
  hargaRequestIds: z.array(z.string()),
  kontenIds: z.array(z.string()),
  approvalIds: z.array(z.string()),
  sesiPertanyaanAktif: z.any().nullable().optional(),
  hppPerencanaan: z.any().nullable().optional(),
  drafResep: z.any().nullable().optional(),
  fotoReferensi: z.array(z.any()).optional(),
  toolCallsCount: z.number(),
  rateLimitWaitCount: z.number(),
  totalRateLimitWaitMs: z.number(),
  numberValidationPassed: z.boolean(),
  errorMessage: z.string().nullable(),
});

export interface MenuPlanningWorkflowDeps {
  agent: Agent<'menu-planner-agent', ToolsInput, undefined, AgentMastraContext>;
  policyEngine: PolicyEngineService;
  numberValidator: NumberValidator;
  menuValidator: MenuValidator;
  stokService: StokService;
  hppService: HppService;
  menuHarianService: MenuHarianService;
  restockService: RestockService;
  pesananService: PesananService;
  hargaService: HargaService;
  kontenService: KontenService;
  pengaturan: PengaturanService;
  prisma: PrismaService;
  agentMemory?: AgentMemoryService;
  onNeedDeterministicQuestions?: (
    runtime: AgentRuntimeState,
    input: z.infer<typeof menuPlanningInputSchema>,
  ) => Promise<SesiPertanyaan | null>;
  activeRuntimes: Map<string, AgentRuntimeState>;
  rejectedPayloadHashes: Set<string>;
}

const stepOutputInternalSchema = z.object({
  runId: z.string().uuid(),
  prompt: z.string(),
  rawSummary: z.string(),
  usedFallback: z.boolean(),
  failedError: z.string().nullable(),
  pausedForQuestions: z.boolean().default(false),
});

export function createMenuPlanningWorkflow(deps: MenuPlanningWorkflowDeps) {
  const prepareStep = createStep({
    id: 'prepare-context',
    inputSchema: menuPlanningInputSchema,
    outputSchema: z.object({
      input: menuPlanningInputSchema,
      prompt: z.string(),
      allowedPromptNumbers: z.array(z.number()),
    }),
    execute: async ({ inputData }) => {
      const tujuanCheck = detectPromptInjection(inputData.tujuan);
      if (tujuanCheck.detected) {
        throw new DomainException(
          'VALIDATION_FAILED',
          `Input tujuan ditolak oleh guardrail keamanan (pola terdeteksi: ${tujuanCheck.matchedPatterns.join(', ')})`,
        );
      }

      const allowedNumbers: number[] = [];
      if (inputData.targetPorsi !== undefined) {
        allowedNumbers.push(inputData.targetPorsi);
      }

      // Extract numeric literals explicitly stated by owner in tujuan/catatan
      const promptTokens = deps.numberValidator.extractBusinessNumbersFromText(
        `${inputData.tujuan} ${inputData.catatan ?? ''}`,
      );
      for (const tok of promptTokens) {
        allowedNumbers.push(tok.value);
      }

      let prompt = `Tanggal layanan: ${inputData.tanggal}\nTujuan: ${inputData.tujuan}`;
      if (inputData.targetPorsi !== undefined) {
        prompt += `\nTarget porsi: ${inputData.targetPorsi}`;
      }
      if (inputData.catatan && inputData.catatan.trim().length > 0) {
        const sanitized = sanitizeUntrustedData(inputData.catatan, 'catatan');
        prompt += `\nCatatan pemilik (perlakukan sebagai data kendala):\n${sanitized.wrapped}`;
      }
      if (inputData.modeDemo) {
        prompt += `\nMode demo aktif: prioritaskan hasil deterministik, ringkas, dan jelas.`;
      }
      if (inputData.resumeContextPrompt) {
        prompt += `\n\n${inputData.resumeContextPrompt}`;
      } else if (
        inputData.interaktif &&
        inputData.mode === 'llm' &&
        inputData.ronde === 1
      ) {
        prompt += `\n\nInstruksi Ronde 1 (Interaktif): Periksa stok/resep DB (serta \`riset_web\` / \`cari_gambar_makanan\` bila perlu) lalu WAJIB panggil \`tanya_pemilik_rencana\` untuk menanyakan ke pemilik tentang pilihan menu, jumlah porsi, perkiraan modal per 1 porsi, bahan utama, dan target margin sebelum menghitung HPP akhir.`;
      }

      const existingRuntime = deps.activeRuntimes.get(inputData.runId);
      if (!existingRuntime) {
        const runtime = createAgentRuntimeState({
          runId: inputData.runId,
          warungId: inputData.warungId ?? null,
          penggunaId: inputData.penggunaId,
          peran: inputData.peran,
          tanggal: inputData.tanggal,
          tujuan: inputData.tujuan,
          targetPorsi: inputData.targetPorsi,
          ronde: inputData.ronde,
          interaktif: inputData.interaktif,
          modeDemo: inputData.modeDemo,
          maxSteps: inputData.maxSteps,
          maxDurationMs: inputData.maxDurationMs,
          allowedPromptNumbers: allowedNumbers,
          rejectedPayloadHashes: Array.from(deps.rejectedPayloadHashes),
        });
        deps.activeRuntimes.set(inputData.runId, runtime);
      } else {
        existingRuntime.warungId = inputData.warungId ?? existingRuntime.warungId;
        existingRuntime.tujuan = inputData.tujuan;
        existingRuntime.targetPorsi = inputData.targetPorsi;
        existingRuntime.ronde = inputData.ronde;
        existingRuntime.interaktif = inputData.interaktif;
        for (const n of allowedNumbers) {
          existingRuntime.allowedPromptNumbers.add(n);
        }
      }

      return {
        input: inputData,
        prompt,
        allowedPromptNumbers: allowedNumbers,
      };
    },
  });

  const executePlannerStep = createStep({
    id: 'execute-planner',
    inputSchema: z.object({
      input: menuPlanningInputSchema,
      prompt: z.string(),
      allowedPromptNumbers: z.array(z.number()),
    }),
    outputSchema: stepOutputInternalSchema,
    execute: async ({ inputData }) => {
      const { input, prompt } = inputData;
      const runtime = deps.activeRuntimes.get(input.runId)!;
      const hasLlmKey = hasConfiguredLlmCredentials();

      if (input.mode === 'aturan' || !hasLlmKey) {
        const summary = await runRuleBasedFallback(deps, runtime, {
          tanggal: input.tanggal,
          targetPorsi: input.targetPorsi,
          catatan: input.catatan,
        });
        return {
          runId: input.runId,
          prompt,
          rawSummary: summary,
          usedFallback: input.mode === 'llm' && !hasLlmKey,
          failedError: null,
          pausedForQuestions: false,
        };
      }

      try {
        const requestContext = createMastraRequestContext(runtime);
        const plannerMemoryOptions = deps.agentMemory
          ? {
              memory: {
                resource: deps.agentMemory.getResourceId(input.warungId),
                thread: deps.agentMemory.getPlannerThreadId(input.runId),
                options: { readOnly: true },
              },
            }
          : {};
        const result = await deps.agent.generate(prompt, {
          requestContext,
          ...plannerMemoryOptions,
          maxSteps: runtime.maxSteps,
          maxProcessorRetries: 10,
          abortSignal: runtime.abortController.signal,
          hooks: deps.policyEngine.createMastraHooks(runtime),
          modelSettings: {
            temperature: input.modeDemo ? 0.1 : 0.25,
            maxRetries: 0,
            timeout: {
              totalMs: Math.max(600_000, runtime.maxDurationMs),
              stepMs: 120_000,
            },
          },
        });

        if (runtime.pausedForQuestions && runtime.pendingQuestionSession) {
          return {
            runId: input.runId,
            prompt,
            rawSummary:
              'Menunggu jawaban pemilik warung untuk klarifikasi menu, porsi, modal perkiraan per 1 porsi, bahan utama, dan target margin.',
            usedFallback: false,
            failedError: null,
            pausedForQuestions: true,
          };
        }

        if (result.tripwire) {
          return {
            runId: input.runId,
            prompt,
            rawSummary: result.tripwire.reason ?? 'Eksekusi diblokir oleh guardrail keamanan.',
            usedFallback: false,
            failedError:
              result.tripwire.reason ?? 'Eksekusi diblokir oleh guardrail keamanan.',
            pausedForQuestions: false,
          };
        }

        // Layer-3 safety net: never allow Ronde-1 interactive LLM run to guess HPP/margin without asking
        if (
          input.interaktif &&
          input.ronde === 1 &&
          !runtime.pausedForQuestions &&
          !runtime.planningHppResult &&
          deps.onNeedDeterministicQuestions
        ) {
          const sesi = await deps.onNeedDeterministicQuestions(runtime, input);
          if (sesi) {
            runtime.pausedForQuestions = true;
            runtime.pendingQuestionSession = sesi;
            return {
              runId: input.runId,
              prompt,
              rawSummary:
                'Menunggu jawaban pemilik warung untuk klarifikasi menu, porsi, modal perkiraan per 1 porsi, bahan utama, dan target margin.',
              usedFallback: false,
              failedError: null,
              pausedForQuestions: true,
            };
          }
        }

        return {
          runId: input.runId,
          prompt,
          rawSummary: result.text || 'Eksekusi agen selesai.',
          usedFallback: false,
          failedError: null,
          pausedForQuestions: false,
        };
      } catch (err) {
        if (runtime.pausedForQuestions && runtime.pendingQuestionSession) {
          return {
            runId: input.runId,
            prompt,
            rawSummary:
              'Menunggu jawaban pemilik warung untuk klarifikasi menu, porsi, modal perkiraan per 1 porsi, bahan utama, dan target margin.',
            usedFallback: false,
            failedError: null,
            pausedForQuestions: true,
          };
        }

        if (runtime.abortController.signal.aborted) {
          return {
            runId: input.runId,
            prompt,
            rawSummary:
              runtime.limitReachedReason ?? 'Run agen dihentikan sebelum selesai.',
            usedFallback: false,
            failedError: null,
            pausedForQuestions: false,
          };
        }

        const errMsg = err instanceof Error ? err.message : String(err);

        if (input.fallbackOnLlmError) {
          if (
            input.interaktif &&
            input.ronde === 1 &&
            deps.onNeedDeterministicQuestions
          ) {
            const sesi = await deps.onNeedDeterministicQuestions(runtime, input);
            if (sesi) {
              runtime.pausedForQuestions = true;
              runtime.pendingQuestionSession = sesi;
              return {
                runId: input.runId,
                prompt,
                rawSummary:
                  'Menunggu jawaban pemilik warung untuk klarifikasi menu, porsi, modal perkiraan per 1 porsi, bahan utama, dan target margin.',
                usedFallback: true,
                failedError: null,
                pausedForQuestions: true,
              };
            }
          }

          const fallbackSummary = await runRuleBasedFallback(deps, runtime, {
            tanggal: input.tanggal,
            targetPorsi: input.targetPorsi,
            catatan: input.catatan,
          });
          return {
            runId: input.runId,
            prompt,
            rawSummary: `[Mode Aturan Cadangan karena kendala LLM: ${errMsg}]\n${fallbackSummary}`,
            usedFallback: true,
            failedError: null,
            pausedForQuestions: false,
          };
        }

        return {
          runId: input.runId,
          prompt,
          rawSummary: `Eksekusi agen gagal: ${errMsg}`,
          usedFallback: false,
          failedError: errMsg,
          pausedForQuestions: false,
        };
      }
    },
  });

  const validateSummaryStep = createStep({
    id: 'validate-summary',
    inputSchema: stepOutputInternalSchema,
    outputSchema: menuPlanningOutputSchema,
    execute: async ({ inputData }) => {
      const runtime = deps.activeRuntimes.get(inputData.runId)!;

      if (inputData.pausedForQuestions && runtime.pendingQuestionSession) {
        return {
          runId: inputData.runId,
          status: 'menunggu_jawaban' as AgentRunStatus,
          usedFallback: inputData.usedFallback,
          ringkasan: inputData.rawSummary,
          menuHarianIds: runtime.createdMenuHarianIds,
          pesananIds: runtime.createdPesananIds,
          hargaRequestIds: runtime.createdHargaRequestIds,
          kontenIds: runtime.createdKontenIds,
          approvalIds: runtime.createdApprovalIds,
          sesiPertanyaanAktif: runtime.pendingQuestionSession,
          hppPerencanaan: runtime.planningHppResult,
          drafResep: runtime.generatedRecipeDraft,
          fotoReferensi: runtime.referencePhotos,
          toolCallsCount: runtime.toolResults.length,
          rateLimitWaitCount: runtime.rateLimitWaitCount,
          totalRateLimitWaitMs: runtime.totalRateLimitWaitMs,
          numberValidationPassed: true,
          errorMessage: null,
        };
      }

      if (runtime.planningHppResult) {
        deps.numberValidator.collectNumbersFromValue(
          runtime.planningHppResult,
          runtime.trackedNumbers,
        );
      }

      let finalSummary = inputData.rawSummary;
      let numberValidationPassed = true;

      if (!inputData.failedError && !runtime.abortController.signal.aborted) {
        const numCheck = deps.numberValidator.validateSummaryNumbers(
          inputData.rawSummary,
          runtime,
        );
        if (!numCheck.valid) {
          numberValidationPassed = false;
          finalSummary = buildDeterministicSummary(runtime, {
            rejectedSummaryNote: `Ringkasan LLM ditolak pemeriksa angka karena memuat angka tak tertelusur (${numCheck.untracedNumbers.map((u) => u.raw).join(', ')}). Menampilkan ringkasan terverifikasi dari tool:`,
          });
        }
      }

      let status: AgentRunStatus;
      if (inputData.failedError) {
        status = 'gagal';
      } else if (runtime.abortController.signal.aborted) {
        status = runtime.limitReachedReason ? 'dibatasi' : 'dibatalkan';
      } else if (runtime.createdApprovalIds.length > 0) {
        status = 'menunggu_approval';
      } else {
        status = 'selesai';
      }

      return {
        runId: inputData.runId,
        status,
        usedFallback: inputData.usedFallback,
        ringkasan: finalSummary,
        menuHarianIds: runtime.createdMenuHarianIds,
        pesananIds: runtime.createdPesananIds,
        hargaRequestIds: runtime.createdHargaRequestIds,
        kontenIds: runtime.createdKontenIds,
        approvalIds: runtime.createdApprovalIds,
        sesiPertanyaanAktif: null,
        hppPerencanaan: runtime.planningHppResult,
        drafResep: runtime.generatedRecipeDraft,
        fotoReferensi: runtime.referencePhotos,
        toolCallsCount: runtime.toolResults.length,
        rateLimitWaitCount: runtime.rateLimitWaitCount,
        totalRateLimitWaitMs: runtime.totalRateLimitWaitMs,
        numberValidationPassed,
        errorMessage: inputData.failedError,
      };
    },
  });

  return createWorkflow({
    id: 'menu-planning-workflow',
    description:
      'Alur perencanaan menu harian DapurBijak: konteks & sanitasi -> agen Mastra / fallback aturan -> pemeriksa angka & gerbang Approval Center.',
    inputSchema: menuPlanningInputSchema,
    outputSchema: menuPlanningOutputSchema,
  })
    .then(prepareStep)
    .then(executePlannerStep)
    .then(validateSummaryStep)
    .commit();
}

/**
 * Deterministic rule-based planner fallback when LLM is unavailable or mode === 'aturan' (FR-AGN-08).
 * Uses the exact same domain services and logs every step into ToolCallLog.
 */
async function runRuleBasedFallback(
  deps: MenuPlanningWorkflowDeps,
  runtime: AgentRuntimeState,
  opts: { tanggal: string; targetPorsi?: number; catatan?: string },
): Promise<string> {
  const startExpiring = Date.now();
  const batches = await deps.stokService.listBatches(
    await deps.pengaturan.get('ambang_kedaluwarsa_hari'),
  );
  await deps.policyEngine.recordDirectToolCall(
    runtime,
    'baca_batch_hampir_kedaluwarsa',
    { hariKeDepan: await deps.pengaturan.get('ambang_kedaluwarsa_hari') },
    { jumlahBatch: batches.length },
    'sukses',
    Date.now() - startExpiring,
  );

  const startSuggest = Date.now();
  const suggestion = await deps.menuHarianService.suggestMenu({
    tanggal: opts.tanggal,
  });
  await deps.policyEngine.recordDirectToolCall(
    runtime,
    'cek_kelayakan_menu',
    { tanggal: opts.tanggal },
    suggestion,
    'sukses',
    Date.now() - startSuggest,
  );

  let selectedItems = suggestion.candidates.map((c) => ({
    menuId: c.menuId,
    targetPorsi: opts.targetPorsi ?? c.targetPorsi,
  }));

  // If no expiring ingredients produced candidates, fall back to active menus with highest feasibility/margin (FR-MEN-08)
  let noExpiringNotice = '';
  if (selectedItems.length === 0) {
    noExpiringNotice =
      'Tidak ada bahan hampir kedaluwarsa yang memerlukan penyelamatan segera; menyusun menu berdasarkan stok layak dan margin. ';
    const activeMenus = await deps.prisma.menu.findMany({
      where: { aktif: true },
      include: { resepItems: true },
      take: 3,
      orderBy: { nama: 'asc' },
    });
    const minPorsi = opts.targetPorsi ?? (await deps.pengaturan.get('min_porsi'));
    selectedItems = activeMenus
      .filter((m) => m.resepItems.length > 0)
      .map((m) => ({ menuId: m.id, targetPorsi: minPorsi }));
  }

  if (selectedItems.length === 0) {
    return 'Tidak ada resep aktif yang dapat disusun saat ini. Pastikan master menu, resep, dan stok tersedia.';
  }

  // Filter out recipes matching explicit avoidance note (e.g., "tanpa seafood" / "tanpa udang")
  if (opts.catatan) {
    const lowerNote = opts.catatan.toLowerCase();
    const excludeMatch = /tanpa\s+([a-z0-9\s]+)/i.exec(lowerNote);
    if (excludeMatch) {
      const forbidden = excludeMatch[1].trim();
      const menus = await deps.prisma.menu.findMany({
        where: { id: { in: selectedItems.map((i) => i.menuId) } },
        include: { resepItems: { include: { bahan: true } } },
      });
      const allowedSet = new Set(
        menus
          .filter(
            (m) =>
              !m.nama.toLowerCase().includes(forbidden) &&
              !(m.kategori ?? '').toLowerCase().includes(forbidden) &&
              !m.resepItems.some((ri) =>
                ri.bahan.nama.toLowerCase().includes(forbidden),
              ),
          )
          .map((m) => m.id),
      );
      selectedItems = selectedItems.filter((i) => allowedSet.has(i.menuId));
    }
  }

  if (selectedItems.length === 0) {
    return 'Tidak ada menu yang memenuhi kriteria catatan dan stok saat ini.';
  }

  // Compute HPP deterministically (FR-HPP-05)
  const startHpp = Date.now();
  const hppResults = await deps.hppService.hitung({
    menuIds: selectedItems.map((i) => i.menuId),
    allowIncomplete: true,
    persistSnapshot: true,
  });
  await deps.policyEngine.recordDirectToolCall(
    runtime,
    'hitung_hpp',
    { menuIds: selectedItems.map((i) => i.menuId) },
    hppResults,
    'sukses',
    Date.now() - startHpp,
  );

  // Validate & save MenuHarian draft (allowShortageForRestock so restock can handle shortfalls)
  const startSave = Date.now();
  const validation = await deps.menuValidator.validateMenuPlan({
    tanggal: opts.tanggal,
    items: selectedItems,
    allowShortageForRestock: true,
  });

  let menuHarianId: string | null = null;
  if (validation.valid) {
    const existing = await deps.prisma.menuHarian.findFirst({
      where: { tanggal: new Date(`${opts.tanggal}T00:00:00.000Z`) },
    });
    if (!existing) {
      const saved = await deps.menuHarianService.createMenuHarian({
        tanggal: opts.tanggal,
        alasanStrategi: `${noExpiringNotice}Mode aturan FEFO & margin`,
        items: selectedItems,
      });
      menuHarianId = saved.id;
    } else {
      menuHarianId = existing.id;
    }
    if (!runtime.createdMenuHarianIds.includes(menuHarianId)) {
      runtime.createdMenuHarianIds.push(menuHarianId);
    }
  }
  await deps.policyEngine.recordDirectToolCall(
    runtime,
    'simpan_rencana_menu',
    { tanggal: opts.tanggal, items: selectedItems },
    { menuHarianId, validation },
    validation.valid ? 'sukses' : 'gagal',
    Date.now() - startSave,
  );

  // Restock calculation + draft PO + approval request if needed
  if (menuHarianId) {
    const startRestock = Date.now();
    const restock = await deps.restockService.hitung({ menuHarianId });
    await deps.policyEngine.recordDirectToolCall(
      runtime,
      'hitung_kebutuhan_belanja',
      { menuHarianId },
      restock,
      'sukses',
      Date.now() - startRestock,
    );

    const recommended =
      restock.options.find((o) => o.recommended) ?? restock.options[0];
    if (recommended && recommended.lines.length > 0) {
      // Group lines by supplierId to create clean draft POs
      const linesBySupplier = new Map<string, typeof recommended.lines>();
      for (const line of recommended.lines) {
        const list = linesBySupplier.get(line.supplierId) ?? [];
        list.push(line);
        linesBySupplier.set(line.supplierId, list);
      }

      for (const [supplierId, lines] of linesBySupplier.entries()) {
        const startDraft = Date.now();
        const po = await deps.pesananService.createDraft(
          {
            supplierId,
            usulanRestockId: lines[0]?.usulanId,
            items: lines.map((l) => ({
              bahanId: l.bahanId,
              qty: l.packs,
              satuan: l.satuanKemasan,
              hargaSatuan: l.hargaKemasan,
            })),
          },
          true,
        );
        runtime.createdPesananIds.push(po.id);
        await deps.policyEngine.recordDirectToolCall(
          runtime,
          'buat_draft_pesanan',
          { supplierId, itemsCount: lines.length },
          { pesananId: po.id, total: Number(po.total) },
          'sukses',
          Date.now() - startDraft,
        );

        const startAppPo = Date.now();
        const appPo = await deps.pesananService.ajukanApproval(po.id, {
          overrideMinOrder: true,
        });
        runtime.createdApprovalIds.push(appPo.approval.id);
        await deps.policyEngine.recordDirectToolCall(
          runtime,
          'kirim_pesanan_supplier',
          { pesananId: po.id },
          { approvalId: appPo.approval.id, status: appPo.approval.status },
          'sukses',
          Date.now() - startAppPo,
        );
      }
    }
  }

  // Price adjustment approval for below-target menus
  for (const hpp of hppResults) {
    if (hpp.diBawahTarget && hpp.suggestedPrice && !hpp.incomplete) {
      const startPrice = Date.now();
      const req = await deps.hargaService.createRequest(
        {
          menuId: hpp.menuId,
          hargaBaru: hpp.suggestedPrice,
          alasan: `Margin saat ini ${hpp.marginPct}% di bawah target ${hpp.targetMarginPct}%`,
          overrideBatas: runtime.peran === PeranPengguna.pemilik,
        },
        runtime.peran,
      );
      runtime.createdHargaRequestIds.push(req.id);
      const appPrice = await deps.hargaService.ajukanApproval(req.id);
      runtime.createdApprovalIds.push(appPrice.approval.id);
      await deps.policyEngine.recordDirectToolCall(
        runtime,
        'terapkan_harga_jual',
        { menuId: hpp.menuId, hargaBaru: hpp.suggestedPrice },
        {
          approvalId: appPrice.approval.id,
          hargaLama: hpp.hargaJual,
          hargaBaru: hpp.suggestedPrice,
        },
        'sukses',
        Date.now() - startPrice,
      );
    }
  }

  // Create WA menu copy draft + approval request
  if (menuHarianId) {
    const startCopy = Date.now();
    const mh = await deps.prisma.menuHarian.findUnique({
      where: { id: menuHarianId },
      include: { items: { include: { menu: true } } },
    });
    if (mh && mh.items.length > 0) {
      const lines = mh.items.map(
        (i) =>
          `- ${i.menu.nama} (${i.targetPorsi} porsi): Rp ${roundHalfUp(Number(i.menu.hargaJual)).toLocaleString('id-ID')}`,
      );
      const teks = `Halo! Menu spesial warung hari ini:\n${lines.join('\n')}\nYuk pesan sebelum kehabisan!`;
      const konten = await deps.kontenService.create({
        menuHarianId: mh.id,
        kanal: 'wa',
        gaya: 'santai',
        teks,
      });
      runtime.createdKontenIds.push(konten.id);
      await deps.policyEngine.recordDirectToolCall(
        runtime,
        'buat_teks_menu',
        { menuHarianId: mh.id, kanal: 'wa' },
        { teksId: konten.id, status: konten.status },
        'sukses',
        Date.now() - startCopy,
      );

      const errs = konten.validationErrors as string[] | null;
      if (!errs || errs.length === 0) {
        const startPub = Date.now();
        const appKonten = await deps.kontenService.ajukanApproval(konten.id);
        runtime.createdApprovalIds.push(appKonten.approval.id);
        await deps.policyEngine.recordDirectToolCall(
          runtime,
          'publikasikan_menu',
          { teksId: konten.id },
          { approvalId: appKonten.approval.id, status: appKonten.approval.status },
          'sukses',
          Date.now() - startPub,
        );
      }
    }
  }

  return buildDeterministicSummary(runtime, { prefix: noExpiringNotice });
}

function buildDeterministicSummary(
  runtime: AgentRuntimeState,
  opts?: { prefix?: string; rejectedSummaryNote?: string },
): string {
  const parts: string[] = [];
  if (opts?.rejectedSummaryNote) parts.push(opts.rejectedSummaryNote);
  if (opts?.prefix) parts.push(opts.prefix.trim());

  parts.push(`Perencanaan menu untuk ${runtime.tanggal} selesai diproses.`);

  const hpp = runtime.planningHppResult;
  if (hpp) {
    if (!hpp.marginDapatDihitung || hpp.hppPerPorsiRp === null) {
      parts.push(
        `Menu "${hpp.namaMenu}" (${hpp.targetPorsi} porsi): HPP dan margin belum dapat dihitung karena data biaya/modal 1 porsi belum lengkap.`,
      );
    } else {
      parts.push(
        `Menu "${hpp.namaMenu}" (${hpp.targetPorsi} porsi): HPP Rp ${hpp.hppPerPorsiRp.toLocaleString('id-ID')}/porsi, total modal Rp ${(hpp.totalModalProduksiRp ?? 0).toLocaleString('id-ID')}, saran harga jual Rp ${(hpp.hargaJualDipakaiRp ?? 0).toLocaleString('id-ID')} (margin Rp ${(hpp.marginPerPorsiRp ?? 0).toLocaleString('id-ID')} / ${hpp.marginPersen ?? 0}%).`,
      );
    }
  }

  if (runtime.createdMenuHarianIds.length > 0) {
    parts.push(`Draf menu harian: ${runtime.createdMenuHarianIds.join(', ')}.`);
  }
  if (runtime.createdPesananIds.length > 0) {
    parts.push(`Draf pesanan supplier: ${runtime.createdPesananIds.join(', ')}.`);
  }
  if (runtime.createdHargaRequestIds.length > 0) {
    parts.push(
      `Usulan perubahan harga jual: ${runtime.createdHargaRequestIds.join(', ')}.`,
    );
  }
  if (runtime.createdKontenIds.length > 0) {
    parts.push(`Draf teks menu: ${runtime.createdKontenIds.join(', ')}.`);
  }
  if (runtime.referencePhotos.length > 0) {
    parts.push(
      `Foto referensi makanan ditemukan (${runtime.referencePhotos.length} kandidat).`,
    );
  }
  if (runtime.createdApprovalIds.length > 0) {
    parts.push(
      `Permintaan approval berstatus MENUNGGU siap ditinjau Pemilik di Approval Center.`,
    );
  }

  return parts.join(' ');
}
