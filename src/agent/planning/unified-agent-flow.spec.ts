import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getJakartaDateString } from '../../common/utils/date.util.js';
import { PeranPengguna, StatusMenuHarian } from '../../generated/prisma/enums.js';
import { DEFAULT_SETTINGS, PengaturanService } from '../../pengaturan/pengaturan.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { EvaluasiService } from '../../evaluasi/evaluasi.service.js';
import { AgentService } from '../agent.service.js';
import { PolicyEngineService } from '../policies/policy-engine.service.js';
import { RunEventService } from '../run-event.service.js';
import { MenuValidator } from '../validators/menu.validator.js';
import { NumberValidator } from '../validators/number.validator.js';

function createStatefulInMemoryPrisma() {
  const warungId = '00000000-0000-4000-8000-000000000010';
  const menuId = '11111111-1111-4111-8111-111111111111';
  const bahanId = 'aaaa1111-1111-4111-8111-111111111111';

  const state = {
    warung: {
      id: warungId,
      nama: 'Warung DapurBijak',
      jamBuka: '08:00',
      jamTutup: '20:00',
      langkahPorsi: 1,
      bufferPersen: 10,
      aktif: true,
    },
    menus: [
      {
        id: menuId,
        warungId,
        nama: 'Ayam Geprek',
        kategori: 'Lauk Utama',
        deskripsi: 'Ayam geprek renyah sambal bajak',
        fotoUrl: null as string | null,
        fotoStatus: null as string | null,
        estimasiMenit: 25,
        langkahMasak: null as unknown,
        jumlahPorsiResep: 10,
        hargaJual: 15000,
        targetMarginPct: 35,
        kapasitasPorsi: 50,
        targetPorsiBerikut: 20 as number | null,
        aktif: true,
        snapshotHpps: [{ hpp: 9500 }],
        resepItems: [] as any[],
      },
    ],
    bahan: [
      {
        id: bahanId,
        warungId,
        nama: 'Ayam Fillet',
        satuanDasar: 'gram',
        batches: [
          {
            qtySisa: 5000,
            hargaPerSatuanDasar: 50,
            tglKedaluwarsa: new Date(Date.now() + 2 * 86400 * 1000),
          },
        ],
      },
    ],
    agentRuns: [] as any[],
    sesiPertanyaan: [] as any[],
    jawabanPertanyaan: [] as any[],
    runEvents: [] as any[],
    toolCallLogs: [] as any[],
    menuHarian: [] as any[],
    evaluasiHarian: [] as any[],
    evaluasiItems: [] as any[],
  };

  const prismaMock: any = {
    warung: {
      findUnique: vi.fn(async ({ where }: any) =>
        where.id === state.warung.id ? state.warung : null,
      ),
      findFirst: vi.fn(async () => state.warung),
    },
    menu: {
      findMany: vi.fn(async () => state.menus),
      findUnique: vi.fn(async ({ where }: any) =>
        state.menus.find((m) => m.id === where.id) ?? null,
      ),
      create: vi.fn(async ({ data }: any) => {
        const created = {
          id: randomUUID(),
          snapshotHpps: [],
          resepItems: [],
          ...data,
        };
        state.menus.push(created);
        return created;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const target = state.menus.find((m) => m.id === where.id);
        if (target) Object.assign(target, data);
        return target;
      }),
    },
    bahan: {
      findMany: vi.fn(async () => state.bahan),
      findUnique: vi.fn(async ({ where }: any) =>
        state.bahan.find((b) => b.id === where.id) ?? null,
      ),
    },
    resepItem: {
      findMany: vi.fn(async () => []),
    },
    snapshotHpp: {
      create: vi.fn(async ({ data }: any) => ({ id: randomUUID(), ...data })),
    },
    agentRun: {
      create: vi.fn(async ({ data }: any) => {
        const row = {
          id: randomUUID(),
          mulai: new Date(),
          selesai: null,
          ...data,
        };
        state.agentRuns.push(row);
        return row;
      }),
      findUnique: vi.fn(async ({ where, include }: any) => {
        const row = state.agentRuns.find((r) => r.id === where.id);
        if (!row) return null;
        return {
          ...row,
          ...(include?.toolCalls
            ? { toolCalls: state.toolCallLogs.filter((t) => t.runId === row.id) }
            : {}),
          ...(include?.events
            ? {
                events: state.runEvents
                  .filter((e) => e.runId === row.id)
                  .sort((a, b) => b.seq - a.seq),
              }
            : {}),
        };
      }),
      findFirst: vi.fn(async ({ where }: any) => {
        const statuses: string[] = where?.status?.in ?? [];
        return (
          state.agentRuns.find((r) =>
            statuses.length > 0 ? statuses.includes(r.status) : true,
          ) ?? null
        );
      }),
      findMany: vi.fn(async () =>
        state.agentRuns.map((r) => ({
          ...r,
          events: state.runEvents
            .filter((e) => e.runId === r.id)
            .sort((a, b) => b.seq - a.seq),
          toolCalls: state.toolCallLogs.filter((t) => t.runId === r.id),
        })),
      ),
      update: vi.fn(async ({ where, data }: any) => {
        const row = state.agentRuns.find((r) => r.id === where.id);
        if (row) Object.assign(row, data);
        return row;
      }),
    },
    sesiPertanyaan: {
      create: vi.fn(async ({ data }: any) => {
        const row = {
          id: data.id ?? randomUUID(),
          dibuatPada: new Date(),
          ...data,
        };
        state.sesiPertanyaan.push(row);
        return row;
      }),
      findFirst: vi.fn(async ({ where }: any) => {
        const matches = state.sesiPertanyaan.filter(
          (s) =>
            (!where.runId || s.runId === where.runId) &&
            (!where.status || s.status === where.status),
        );
        return matches[matches.length - 1] ?? null;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const row = state.sesiPertanyaan.find((s) => s.id === where.id);
        if (row) {
          if (data.status) row.status = data.status;
          if (data.versi?.increment) row.versi += data.versi.increment;
        }
        return row;
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const s of state.sesiPertanyaan) {
          const matchRun = !where?.runId || s.runId === where.runId;
          const matchEval =
            !where?.evaluasiId?.in || where.evaluasiId.in.includes(s.evaluasiId);
          const matchStatus = !where?.status || s.status === where.status;
          if (matchRun && matchEval && matchStatus) {
            if (data.status) s.status = data.status;
            count += 1;
          }
        }
        return { count };
      }),
    },
    jawabanPertanyaan: {
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const existing = state.jawabanPertanyaan.find(
          (j) =>
            j.sesiId === where.sesiId_pertanyaanId.sesiId &&
            j.pertanyaanId === where.sesiId_pertanyaanId.pertanyaanId,
        );
        if (existing) {
          Object.assign(existing, update);
          return existing;
        }
        const created = { id: randomUUID(), ...create };
        state.jawabanPertanyaan.push(created);
        return created;
      }),
    },
    runEvent: {
      aggregate: vi.fn(async ({ where }: any) => {
        const events = state.runEvents.filter((e) => e.runId === where.runId);
        const maxSeq = events.reduce((m, e) => Math.max(m, e.seq), 0);
        return { _max: { seq: maxSeq } };
      }),
      create: vi.fn(async ({ data }: any) => {
        const row = { id: randomUUID(), dibuatPada: new Date(), ...data };
        state.runEvents.push(row);
        return row;
      }),
      findFirst: vi.fn(async ({ where }: any) =>
        state.runEvents.find(
          (e) =>
            e.runId === where.runId &&
            (!where.event || e.event === where.event),
        ) ?? null,
      ),
      findMany: vi.fn(async ({ where }: any) =>
        state.runEvents
          .filter((e) => e.runId === where.runId)
          .sort((a, b) => b.seq - a.seq),
      ),
    },
    toolCallLog: {
      create: vi.fn(async ({ data }: any) => {
        const row = { id: randomUUID(), dibuatPada: new Date(), ...data };
        state.toolCallLogs.push(row);
        return row;
      }),
      findMany: vi.fn(async ({ where }: any) =>
        state.toolCallLogs.filter((t) => t.runId === where.runId),
      ),
    },
    menuHarian: {
      findFirst: vi.fn(async ({ where, include }: any) => {
        const found = state.menuHarian.find(
          (mh) => !where.warungId || mh.warungId === where.warungId,
        );
        if (!found) return null;
        if (include?.items) {
          return {
            ...found,
            items: found.items.map((it: any) => ({
              ...it,
              menu: state.menus.find((m) => m.id === it.menuId) ?? state.menus[0],
            })),
          };
        }
        return found;
      }),
      findUnique: vi.fn(async ({ where, include }: any) => {
        const found = state.menuHarian.find((mh) => mh.id === where.id);
        if (!found) return null;
        if (include?.items) {
          return {
            ...found,
            items: found.items.map((it: any) => ({
              ...it,
              menu: state.menus.find((m) => m.id === it.menuId) ?? state.menus[0],
            })),
          };
        }
        return found;
      }),
      create: vi.fn(async ({ data }: any) => {
        const id = randomUUID();
        const items = (data.items?.create ?? []).map((it: any) => ({
          id: randomUUID(),
          menuHarianId: id,
          ...it,
        }));
        const created = { id, ...data, items };
        state.menuHarian.push(created);
        return created;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const found = state.menuHarian.find((mh) => mh.id === where.id);
        if (found) Object.assign(found, data);
        return found;
      }),
    },
    menuHarianItem: {
      upsert: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
    },
    evaluasiHarian: {
      upsert: vi.fn(async ({ create }: any) => {
        const row = {
          id: randomUUID(),
          dibuatPada: new Date(),
          versi: 1,
          ...create,
        };
        state.evaluasiHarian.push(row);
        return row;
      }),
      findMany: vi.fn(async ({ where }: any = {}) =>
        state.evaluasiHarian.filter((e) => {
          if (where?.runId && e.runId !== where.runId) return false;
          if (where?.status?.in && !where.status.in.includes(e.status)) return false;
          return true;
        }),
      ),
      updateMany: vi.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const e of state.evaluasiHarian) {
          if (!where?.id?.in || where.id.in.includes(e.id)) {
            if (data.status) e.status = data.status;
            if (data.versi?.increment) e.versi += data.versi.increment;
            count += 1;
          }
        }
        return { count };
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const row = state.evaluasiHarian.find((e) => e.id === where.id);
        if (row) Object.assign(row, data);
        return row;
      }),
    },
    evaluasiItem: {
      upsert: vi.fn(async ({ create }: any) => {
        const menu = state.menus.find((m) => m.id === create.menuId);
        const row = { id: randomUUID(), ...create, menu };
        state.evaluasiItems.push(row);
        return row;
      }),
      findMany: vi.fn(async ({ where }: any) =>
        state.evaluasiItems.filter((i) => i.evaluasiId === where.evaluasiId),
      ),
    },
    mutasiStok: {
      count: vi.fn(async () => 0),
    },
    hariLibur: {
      findUnique: vi.fn(async () => null),
    },
    rejectedPayload: {
      findUnique: vi.fn(async () => null),
    },
    $transaction: vi.fn(async (cb: (tx: any) => unknown) => cb(prismaMock)),
  };

  return { prismaMock, state, warungId, menuId, bahanId };
}

describe('Unified Interactive Agent Flow + Apply Plan -> Evaluasi Loop', () => {
  let prevGeminiKey: string | undefined;

  beforeEach(() => {
    prevGeminiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = 'test-fake-key-for-unit';
  });

  afterEach(() => {
    if (prevGeminiKey === undefined) {
      delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    } else {
      process.env.GOOGLE_GENERATIVE_AI_API_KEY = prevGeminiKey;
    }
  });

  const actor = {
    id: '00000000-0000-4000-8000-000000000001',
    warungId: '00000000-0000-4000-8000-000000000010',
    nama: 'Pemilik Warung',
    email: 'owner@warung.id',
    peran: PeranPengguna.pemilik,
    kontak: null,
    aktif: true,
  };

  it('pauses in Ronde 1 with warung questions, computes accurate HPP/margin in Ronde 2, applies plan, and feeds /evaluasi', async () => {
    const { prismaMock, state, bahanId } = createStatefulInMemoryPrisma();
    const pengaturan = {
      get: vi.fn(async (k: keyof typeof DEFAULT_SETTINGS) => DEFAULT_SETTINGS[k]),
    } as unknown as PengaturanService;
    const numberValidator = new NumberValidator();
    const policyEngine = new PolicyEngineService(
      prismaMock as unknown as PrismaService,
      numberValidator,
    );
    const menuValidator = new MenuValidator(
      prismaMock as unknown as PrismaService,
      pengaturan,
    );
    const runEventService = new RunEventService(
      prismaMock as unknown as PrismaService,
    );

    const agentService = new AgentService(
      prismaMock as unknown as PrismaService,
      pengaturan,
      { listBatches: vi.fn().mockResolvedValue([]) } as any,
      { hitung: vi.fn().mockResolvedValue([]) } as any,
      { suggestMenu: vi.fn().mockResolvedValue({ candidates: [] }), createMenuHarian: vi.fn() } as any,
      { hitung: vi.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      policyEngine,
      menuValidator,
      numberValidator,
      undefined,
      undefined,
      undefined,
      runEventService,
      undefined,
    );

    const plannerAgent = agentService.getMastra().getAgent('menuPlannerAgent');
    let generateCall = 0;
    vi.spyOn(plannerAgent, 'generate').mockImplementation(
      async (_prompt: any, opts: any) => {
        generateCall += 1;
        const tools = agentService.getTools();
        if (generateCall === 1) {
          // Ronde 1: LLM calls tanya_pemilik_rencana
          await tools.tanya_pemilik_rencana.execute(
            {
              ringkasanKebutuhan: 'Susun menu Ayam Geprek Sambal Matah',
              pertanyaan: [
                {
                  kode: 'FOKUS_MENU',
                  teks: 'Menu apa yang ingin dimasak besok di warung?',
                  alasan: 'Menentukan resep & HPP',
                  wajib: true,
                },
                {
                  kode: 'TARGET_PORSI',
                  teks: 'Butuh berapa porsi yang disiapkan?',
                  alasan: 'Menghitung total modal dan kebutuhan bahan',
                  wajib: true,
                },
                {
                  kode: 'MODAL_PER_PORSI',
                  teks: 'Perkiraan modal bahan per 1 porsi berapa rupiah?',
                  alasan: 'Agar HPP dan margin akurat',
                  wajib: true,
                },
              ],
            },
            { requestContext: opts.requestContext },
          );
          return { text: '', finishReason: 'abort' } as any;
        }

        // Ronde 2: LLM calls hitung_hpp_perencanaan with owner answers
        const hppRes = await tools.hitung_hpp_perencanaan.execute(
          {
            namaMenu: 'Ayam Geprek Sambal Matah',
            targetPorsi: 30,
            modalPerPorsiPemilikRp: 10500,
            bahanDipilih: [{ bahanId, namaBahan: 'Ayam Fillet' }],
            targetMarginPct: 35,
          },
          { requestContext: opts.requestContext },
        );
        return {
          text: `Rencana "${hppRes.namaMenu}" untuk 30 porsi: HPP Rp ${hppRes.hppPerPorsiRp}/porsi, total modal Rp ${hppRes.totalModalProduksiRp}, saran harga jual Rp ${hppRes.saranHargaJualRp} (margin ${hppRes.marginPersen}%).`,
        } as any;
      },
    );

    const today = getJakartaDateString();

    // Phase 1: Start unified interactive run
    const r1 = await agentService.startRun(
      {
        tanggal: today,
        tujuan: 'Bantu rencanakan Ayam Geprek Sambal Matah untuk jualan besok',
        mode: 'llm',
        interaktif: true,
        modeDemo: false,
        fallbackOnLlmError: true,
        async: false,
      },
      actor,
    );

    expect(r1.status).toBe('menunggu_jawaban');
    expect('sesiPertanyaanAktif' in r1 && r1.sesiPertanyaanAktif).toBeTruthy();
    const sesi = (r1 as any).sesiPertanyaanAktif;
    expect(sesi.pertanyaan.map((q: any) => q.kode)).toContain('MODAL_PER_PORSI');
    expect(sesi.pertanyaan.map((q: any) => q.kode)).toContain('BAHAN_UTAMA');
    expect(sesi.pertanyaan.map((q: any) => q.kode)).toContain('TARGET_MARGIN');

    // Phase 2: Owner answers questions
    const qMenu = sesi.pertanyaan.find((q: any) => q.kode === 'FOKUS_MENU');
    const qPorsi = sesi.pertanyaan.find((q: any) => q.kode === 'TARGET_PORSI');
    const qModal = sesi.pertanyaan.find((q: any) => q.kode === 'MODAL_PER_PORSI');
    const qBahan = sesi.pertanyaan.find((q: any) => q.kode === 'BAHAN_UTAMA');
    const qMargin = sesi.pertanyaan.find((q: any) => q.kode === 'TARGET_MARGIN');

    const r2 = await agentService.jawabRun(
      r1.runId,
      {
        versi: sesi.versi,
        jawaban: [
          ...(qMenu ? [{ pertanyaanId: qMenu.id, status: 'DIJAWAB' as const, nilai: '__MENU_BARU__' }] : []),
          { pertanyaanId: qPorsi.id, status: 'DIJAWAB', nilai: 30 },
          { pertanyaanId: qModal.id, status: 'DIJAWAB', nilai: 10500 },
          { pertanyaanId: qBahan.id, status: 'DIJAWAB', nilai: [bahanId] },
          { pertanyaanId: qMargin.id, status: 'DIJAWAB', nilai: 35 },
        ],
      },
      actor,
    );

    expect(r2.status).toBe('selesai');
    expect(r2.numberValidationPassed).toBe(true);
    expect(r2.hppPerencanaan.hppPerPorsiRp).toBe(10500);
    expect(r2.hppPerencanaan.totalModalProduksiRp).toBe(315000);
    expect(r2.hppPerencanaan.saranHargaJualRp).toBe(16500);
    expect(r2.hppPerencanaan.marginPersen).toBe(36.4);

    // Phase 3: Apply plan & feed /evaluasi
    const applied = await agentService.applyRunPlan(
      r1.runId,
      { tanggal: today },
      actor,
    );
    expect(applied.siapEvaluasi).toBe(true);
    expect(applied.targetPorsi).toBe(30);
    expect(applied.hargaJualRp).toBe(16500);
    expect(state.menuHarian[0].status).toBe(StatusMenuHarian.disetujui);

    // EvaluasiService sees candidate & starts evaluation directly from applied agent log
    const evalService = new EvaluasiService(
      prismaMock as unknown as PrismaService,
      {
        validateQuestions: vi.fn((q) => q),
        getSession: vi.fn(),
      } as any,
      pengaturan,
      { hitung: vi.fn() } as any,
      {} as any,
      undefined,
      undefined,
      runEventService,
      undefined,
    );

    const candidates = await evalService.listAgentPlanCandidates(actor.warungId);
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates[0].runId).toBe(r1.runId);
    expect(candidates[0].sudahDiterapkan).toBe(true);
    expect(candidates[0].hppPerPorsiRp).toBe(10500);

    const evalStarted = await evalService.startEvaluation(
      {
        tanggal: today,
        pemicu: 'MANUAL',
        sourceAgentRunId: r1.runId,
        catatanPemilik: 'Cepat habis jam 11, harga terasa kemurahan',
      },
      actor,
    );
    expect(evalStarted.status).toBe('MENUNGGU_JAWABAN');
    expect(
      state.evaluasiItems.some((item) => item.porsiDisiapkan === 30),
    ).toBe(true);
  });

  it('strictly refuses fake margin when owner answers TIDAK_TAHU for modal on custom unpriced menu', async () => {
    const { prismaMock } = createStatefulInMemoryPrisma();
    const pengaturan = {
      get: vi.fn(async (k: keyof typeof DEFAULT_SETTINGS) => DEFAULT_SETTINGS[k]),
    } as unknown as PengaturanService;
    const numberValidator = new NumberValidator();
    const policyEngine = new PolicyEngineService(
      prismaMock as unknown as PrismaService,
      numberValidator,
    );
    const menuValidator = new MenuValidator(
      prismaMock as unknown as PrismaService,
      pengaturan,
    );
    const runEventService = new RunEventService(
      prismaMock as unknown as PrismaService,
    );

    const agentService = new AgentService(
      prismaMock as unknown as PrismaService,
      pengaturan,
      { listBatches: vi.fn().mockResolvedValue([]) } as any,
      { hitung: vi.fn().mockResolvedValue([]) } as any,
      { suggestMenu: vi.fn().mockResolvedValue({ candidates: [] }), createMenuHarian: vi.fn() } as any,
      { hitung: vi.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      policyEngine,
      menuValidator,
      numberValidator,
      undefined,
      undefined,
      undefined,
      runEventService,
      undefined,
    );

    const plannerAgent = agentService.getMastra().getAgent('menuPlannerAgent');
    let round = 0;
    vi.spyOn(plannerAgent, 'generate').mockImplementation(async (_p, opts: any) => {
      round += 1;
      if (round === 1) {
        // Test Layer-3 safety net: LLM skips tanya_pemilik_rencana -> backend forces warung questions
        return { text: 'Mencoba langsung tanpa tanya', finishReason: 'stop' } as any;
      }
      const hppRes = await agentService
        .getTools()
        .hitung_hpp_perencanaan.execute(
          {
            namaMenu: 'Soto Betawi Spesial',
            targetPorsi: 25,
            bahanDipilih: [{ namaBahan: 'Daging Sapi' }],
            targetMarginPct: 35,
          },
          { requestContext: opts.requestContext },
        );
      return {
        text: `HPP dan margin untuk ${hppRes.namaMenu} belum dapat dihitung karena data biaya belum lengkap.`,
      } as any;
    });

    const r1 = await agentService.startRun(
      {
        tanggal: '2026-12-26',
        tujuan: 'Buat rencana Soto Betawi Spesial',
        mode: 'llm',
        interaktif: true,
        modeDemo: false,
        fallbackOnLlmError: true,
        async: false,
      },
      actor,
    );

    expect(r1.status).toBe('menunggu_jawaban');
    const sesi = (r1 as any).sesiPertanyaanAktif;
    const qPorsi = sesi.pertanyaan.find((q: any) => q.kode === 'TARGET_PORSI');
    const qModal = sesi.pertanyaan.find((q: any) => q.kode === 'MODAL_PER_PORSI');

    const r2 = await agentService.jawabRun(
      r1.runId,
      {
        versi: sesi.versi,
        jawaban: [
          { pertanyaanId: qPorsi.id, status: 'DIJAWAB', nilai: 25 },
          { pertanyaanId: qModal.id, status: 'TIDAK_TAHU' },
        ],
      },
      actor,
    );

    expect(r2.hppPerencanaan.sumberHpp).toBe('DATA_TIDAK_LENGKAP');
    expect(r2.hppPerencanaan.marginDapatDihitung).toBe(false);
    expect(r2.hppPerencanaan.hppPerPorsiRp).toBeNull();
    expect(r2.hppPerencanaan.marginPerPorsiRp).toBeNull();
    expect(r2.hppPerencanaan.marginPersen).toBeNull();
  });

  it('allows cancelling uppercase MENUNGGU_JAWABAN agent runs and unsticks linked EvaluasiHarian & SesiPertanyaan', async () => {
    const { prismaMock, state, warungId } = createStatefulInMemoryPrisma();
    const pengaturan = {
      get: vi.fn(async (k: keyof typeof DEFAULT_SETTINGS) => DEFAULT_SETTINGS[k]),
    } as unknown as PengaturanService;
    const numberValidator = new NumberValidator();
    const policyEngine = new PolicyEngineService(
      prismaMock as unknown as PrismaService,
      numberValidator,
    );
    const menuValidator = new MenuValidator(
      prismaMock as unknown as PrismaService,
      pengaturan,
    );
    const runEventService = new RunEventService(
      prismaMock as unknown as PrismaService,
    );

    const agentService = new AgentService(
      prismaMock as unknown as PrismaService,
      pengaturan,
      { listBatches: vi.fn().mockResolvedValue([]) } as any,
      { hitung: vi.fn().mockResolvedValue([]) } as any,
      { suggestMenu: vi.fn().mockResolvedValue({ candidates: [] }), createMenuHarian: vi.fn() } as any,
      { hitung: vi.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      policyEngine,
      menuValidator,
      numberValidator,
      undefined,
      undefined,
      undefined,
      runEventService,
      undefined,
    );

    const runId = randomUUID();
    const evalId = randomUUID();
    state.agentRuns.push({
      id: runId,
      warungId,
      penggunaId: actor.id,
      tujuan: 'EVALUASI_HARIAN',
      pemicu: 'evaluasi:2026-12-25',
      status: 'MENUNGGU_JAWABAN',
      mulai: new Date(),
      selesai: null,
    });
    state.evaluasiHarian.push({
      id: evalId,
      warungId,
      runId,
      status: 'MENUNGGU_JAWABAN',
      versi: 1,
    });
    state.sesiPertanyaan.push({
      id: randomUUID(),
      evaluasiId: evalId,
      runId,
      ronde: 1,
      status: 'DIAJUKAN',
    });

    const cancelled = await agentService.cancelRun(runId);
    expect(cancelled.status).toBe('dibatalkan');
    expect(state.evaluasiHarian[0].status).toBe('GAGAL');
    expect(state.sesiPertanyaan[0].status).toBe('KEDALUWARSA');
  });

  it('auto-cleans stale BERJALAN (>5m) runs before starting /evaluasi and rolls back failed startEvaluation', async () => {
    const { prismaMock, state, warungId } = createStatefulInMemoryPrisma();
    const pengaturan = {
      get: vi.fn(async (k: keyof typeof DEFAULT_SETTINGS) => DEFAULT_SETTINGS[k]),
    } as unknown as PengaturanService;
    const runEventService = new RunEventService(
      prismaMock as unknown as PrismaService,
    );

    const staleRunId = randomUUID();
    state.agentRuns.push({
      id: staleRunId,
      warungId,
      penggunaId: actor.id,
      tujuan: 'EVALUASI_HARIAN',
      pemicu: 'evaluasi:stale',
      status: 'BERJALAN',
      mulai: new Date(Date.now() - 10 * 60 * 1000),
      selesai: null,
    });
    state.evaluasiHarian.push({
      id: randomUUID(),
      warungId,
      runId: staleRunId,
      status: 'BERJALAN',
      versi: 1,
    });

    const evalSvc = new EvaluasiService(
      prismaMock as unknown as PrismaService,
      {
        validateQuestions: vi.fn((q) => q),
        getSession: vi.fn(),
      } as any,
      pengaturan,
      { hitung: vi.fn() } as any,
      {} as any,
      undefined,
      undefined,
      runEventService,
      undefined,
    );

    // Stale >5m run is auto-expired so startEvaluation does NOT throw 409 RUN_AKTIF
    const started = await evalSvc.startEvaluation(
      { tanggal: getJakartaDateString(), pemicu: 'MANUAL' },
      actor,
    );
    expect(started.status).toBe('MENUNGGU_JAWABAN');
    expect(state.agentRuns[0].status).toBe('dibatalkan');
    expect(state.evaluasiHarian[0].status).toBe('GAGAL');

    // Reset active runs cleanly, then force mid-flight error during startEvaluation
    state.agentRuns.forEach((r) => {
      r.status = 'SELESAI';
    });
    const crashingKuesioner = {
      validateQuestions: vi.fn(() => {
        throw new Error('Catalog boom');
      }),
      getSession: vi.fn(),
    } as any;
    const crashingEvalSvc = new EvaluasiService(
      prismaMock as unknown as PrismaService,
      crashingKuesioner,
      pengaturan,
      { hitung: vi.fn() } as any,
      {} as any,
      undefined,
      undefined,
      runEventService,
      undefined,
    );

    await expect(
      crashingEvalSvc.startEvaluation(
        { tanggal: getJakartaDateString(), pemicu: 'MANUAL' },
        actor,
      ),
    ).rejects.toThrow('Catalog boom');

    const latestRun = state.agentRuns[state.agentRuns.length - 1];
    expect(latestRun.status).toBe('GAGAL');
  });
});
