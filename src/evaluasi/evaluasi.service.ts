import { Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ApprovalService } from '../approval/approval.service.js';
import { AuditService } from '../audit/audit.service.js';
import { DomainException } from '../common/exceptions/domain.exception.js';
import {
  diffDays,
  formatDateOnly,
  getJakartaDateString,
  parseDateOnly,
} from '../common/utils/date.util.js';
import { roundHalfUpDecimals } from '../common/utils/math.util.js';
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
} from '../generated/prisma/client.js';
import { HppService } from '../hpp/hpp.service.js';
import { JawabSesiDto, PertanyaanItem } from '../kuesioner/kuesioner.schemas.js';
import { KuesionerService } from '../kuesioner/kuesioner.service.js';
import { PengaturanService } from '../pengaturan/pengaturan.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  MulaiEvaluasiDto,
  UpdateWarungEvalSettingsDto,
} from './evaluasi.schemas.js';

export interface HistoryWindowRow {
  tanggal: string;
  porsiDisiapkan: number;
  porsiTerjual: number;
  porsiSisa: number;
  sellThroughPersen: number;
  kehabisan: boolean;
  jamHabis: string | null;
  kecepatanHabis: number | null;
  pemintaTakTerlayani: number;
  keluhanHarga: KeluhanHarga | null;
  kendalaTambah: KendalaTambah | null;
}

@Injectable()
export class EvaluasiService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly kuesionerService: KuesionerService,
    private readonly pengaturan: PengaturanService,
    private readonly hppService: HppService,
    private readonly approvalService: ApprovalService,
    @Optional() private readonly auditService?: AuditService,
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

    const activeRun = await this.prisma.agentRun.findFirst({
      where: { status: 'berjalan' },
      select: { id: true },
    });
    if (activeRun) {
      throw new DomainException(
        'STATE_CONFLICT',
        'RUN_AKTIF: masih ada run agen yang sedang berjalan',
      );
    }

    const tanggalDate = parseDateOnly(dto.tanggal);
    const tipeHari =
      (dto.tipeHari as TipeHariEvaluasi | undefined) ??
      this.inferDayType(tanggalDate);

    // Get warung config
    const warung = actor.warungId
      ? await this.prisma.warung.findUnique({ where: { id: actor.warungId } })
      : await this.prisma.warung.findFirst({ where: { aktif: true } });

    const jamBuka = warung?.jamBuka ?? '08:00';
    const jamTutup = warung?.jamTutup ?? '20:00';

    // Load planned daily menu or active menus
    const mh = await this.prisma.menuHarian.findFirst({
      where: { tanggal: tanggalDate },
      include: { items: { include: { menu: true } } },
    });

    const menuPlans =
      mh && mh.items.length > 0
        ? mh.items.map((i) => ({
            menu: i.menu,
            disiapkan: i.targetPorsi,
          }))
        : (
            await this.prisma.menu.findMany({
              where: { aktif: true },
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
          warungId: warung?.id ?? actor.warungId ?? randomUUID(),
          tanggal: tanggalDate,
        },
      },
      create: {
        warungId: warung?.id ?? null,
        tanggal: tanggalDate,
        tipeHari,
        status: StatusEvaluasi.BERJALAN,
        pemicu: dto.pemicu,
      },
      update: {
        tipeHari,
        status: StatusEvaluasi.BERJALAN,
        pemicu: dto.pemicu,
      },
    });

    // Seed initial EvaluasiItem rows if missing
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
        },
        update: {},
      });
    }

    // Build questionnaire for data gaps (FR-PTN-07)
    const items = await this.prisma.evaluasiItem.findMany({
      where: { evaluasiId: evaluasi.id },
      include: { menu: true },
      orderBy: { menu: { nama: 'asc' } },
    });

    const questions: PertanyaanItem[] = [];
    for (const item of items) {
      if (questions.length >= 5) break;
      if (item.porsiTerjual === 0 && item.porsiSisa === item.porsiDisiapkan) {
        questions.push({
          id: `q-sisa-${item.menuId.slice(0, 8)}`,
          kode: 'PORSI_SISA',
          tipe: 'ANGKA',
          teks: `Berapa porsi sisa ${item.menu.nama} (${dto.tanggal})?`,
          alasan: 'Menghitung porsi terjual dari porsi disiapkan.',
          wajib: true,
          peran: 'SEMUA',
          resepId: item.menuId,
          angka: { min: 0, maks: item.porsiDisiapkan, langkah: 1, satuan: 'porsi' },
          bawaan: 0,
        });
      }
      if (questions.length >= 5) break;
      if (item.pemintaTakTerlayani === 0) {
        questions.push({
          id: `q-peminta-${item.menuId.slice(0, 8)}`,
          kode: 'PEMINTA_TAK_TERLAYANI',
          tipe: 'ANGKA',
          teks: `Perkiraan berapa orang mencari ${item.menu.nama} tapi kehabisan?`,
          alasan: 'Permintaan saat kehabisan tidak terlihat dari catatan penjualan.',
          wajib: false,
          peran: 'SEMUA',
          resepId: item.menuId,
          angka: { min: 0, maks: 100, langkah: 1, satuan: 'orang' },
          bawaan: 0,
        });
      }
      if (questions.length >= 5) break;
      if (!item.jamHabis) {
        questions.push({
          id: `q-jam-${item.menuId.slice(0, 8)}`,
          kode: 'JAM_HABIS',
          tipe: 'WAKTU',
          teks: `Jika habis, ${item.menu.nama} habis jam berapa?`,
          alasan: 'Menilai kecepatan habis untuk peluang penyesuaian harga.',
          wajib: false,
          peran: 'SEMUA',
          resepId: item.menuId,
          waktu: { min: jamBuka, maks: jamTutup },
        });
      }
      if (questions.length >= 5) break;
      if (!item.kendalaTambah) {
        questions.push({
          id: `q-kendala-${item.menuId.slice(0, 8)}`,
          kode: 'KENDALA_TAMBAH',
          tipe: 'PILIHAN_TUNGGAL',
          teks: `Apakah porsi ${item.menu.nama} bisa ditambah?`,
          alasan: 'Menentukan saran tambah porsi atau penyesuaian harga.',
          wajib: false,
          peran: 'PEMILIK',
          resepId: item.menuId,
          opsi: [
            { nilai: 'BISA_TAMBAH', label: 'Bisa ditambah' },
            { nilai: 'TERBATAS_BAHAN', label: 'Terbatas bahan' },
            { nilai: 'TERBATAS_KAPASITAS', label: 'Terbatas kompor/tenaga' },
            { nilai: 'TIDAK_TAHU', label: 'Tidak tahu' },
          ],
        });
      }
      if (questions.length >= 5) break;
      if (!item.keluhanHarga) {
        questions.push({
          id: `q-keluhan-${item.menuId.slice(0, 8)}`,
          kode: 'KELUHAN_HARGA',
          tipe: 'PILIHAN_TUNGGAL',
          teks: `Ada keluhan harga mahal untuk ${item.menu.nama}?`,
          alasan: 'Kenaikan harga tidak disarankan bila banyak keberatan.',
          wajib: false,
          peran: 'PEMILIK',
          resepId: item.menuId,
          opsi: [
            { nilai: 'TIDAK_ADA', label: 'Tidak ada' },
            { nilai: 'SEDIKIT', label: 'Sedikit' },
            { nilai: 'BANYAK', label: 'Banyak' },
            { nilai: 'TIDAK_TAHU', label: 'Tidak tahu' },
          ],
        });
      }
    }

    let sesiId: string | null = null;
    if (questions.length > 0) {
      const validated = this.kuesionerService.validateQuestions(questions);
      const sesi = await this.prisma.sesiPertanyaan.create({
        data: {
          evaluasiId: evaluasi.id,
          ronde: 1,
          status: StatusSesiPertanyaan.DIAJUKAN,
          pertanyaanJson: validated as unknown as Prisma.InputJsonValue,
          drafJson: {} as Prisma.InputJsonValue,
          kedaluwarsaPada: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
      });
      sesiId = sesi.id;
      await this.prisma.evaluasiHarian.update({
        where: { id: evaluasi.id },
        data: { status: StatusEvaluasi.MENUNGGU_JAWABAN },
      });
    } else {
      await this.computeSuggestionsForEvaluation(evaluasi.id);
    }

    return {
      evaluasiId: evaluasi.id,
      sesiAktifId: sesiId,
      status: sesiId ? StatusEvaluasi.MENUNGGU_JAWABAN : StatusEvaluasi.SELESAI,
    };
  }

  listEvaluations(limit = 14) {
    return this.prisma.evaluasiHarian.findMany({
      take: Math.min(limit, 60),
      orderBy: { tanggal: 'desc' },
      include: {
        items: { include: { menu: true } },
        saran: true,
        sesi: { orderBy: { ronde: 'desc' }, take: 1 },
      },
    });
  }

  async getEvaluation(id: string) {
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
    return ev;
  }

  async answerEvaluationSession(
    sesiId: string,
    dto: JawabSesiDto,
    actor: { id: string; role: PeranPengguna },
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
      throw new DomainException('STATE_CONFLICT', 'SESI_KEDALUWARSA');
    }
    if (sesi.status !== StatusSesiPertanyaan.DIAJUKAN) {
      throw new DomainException('STATE_CONFLICT', `Sesi sudah ${sesi.status}`);
    }

    const evaluasi = await this.prisma.evaluasiHarian.findUnique({
      where: { id: sesi.evaluasiId },
      include: { warung: true },
    });
    if (!evaluasi) {
      throw new DomainException('NOT_FOUND', 'Evaluasi tidak ditemukan');
    }

    const jamBuka = evaluasi.warung?.jamBuka ?? '08:00';
    const jamTutup = evaluasi.warung?.jamTutup ?? '20:00';
    const questions = sesi.pertanyaanJson as unknown as PertanyaanItem[];
    const qMap = new Map(questions.map((q) => [q.id, q]));

    for (const ans of dto.jawaban) {
      const q = qMap.get(ans.pertanyaanId);
      if (!q) {
        throw new DomainException(
          'VALIDATION_FAILED',
          `Pertanyaan '${ans.pertanyaanId}' tidak ada di sesi ini`,
        );
      }
      if (q.peran === 'PEMILIK' && actor.role !== PeranPengguna.pemilik) {
        throw new DomainException(
          'FORBIDDEN_ROLE',
          'Staf tidak boleh menjawab pertanyaan PEMILIK',
        );
      }
    }

    await this.prisma.$transaction(async (tx) => {
      for (const ans of dto.jawaban) {
        const q = qMap.get(ans.pertanyaanId)!;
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
            nilaiJson:
              ans.nilai === null
                ? Prisma.JsonNull
                : (ans.nilai as Prisma.InputJsonValue),
            dijawabOleh: actor.id,
          },
          update: {
            nilaiJson:
              ans.nilai === null
                ? Prisma.JsonNull
                : (ans.nilai as Prisma.InputJsonValue),
            dijawabOleh: actor.id,
          },
        });

        if (ans.nilai === null || !q.resepId) continue;

        const item = await tx.evaluasiItem.findUnique({
          where: {
            evaluasiId_menuId: {
              evaluasiId: evaluasi.id,
              menuId: q.resepId,
            },
          },
        });
        if (!item) continue;

        if (q.kode === 'PORSI_SISA' && typeof ans.nilai === 'number') {
          const sisa = Math.max(0, Math.min(item.porsiDisiapkan, Math.round(ans.nilai)));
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
        } else if (q.kode === 'KEHABISAN' && typeof ans.nilai === 'boolean') {
          await tx.evaluasiItem.update({
            where: { id: item.id },
            data: { kehabisan: ans.nilai },
          });
        } else if (q.kode === 'JAM_HABIS' && typeof ans.nilai === 'string') {
          const f = this.computeSellOutSpeed(ans.nilai, jamBuka, jamTutup);
          await tx.evaluasiItem.update({
            where: { id: item.id },
            data: {
              jamHabis: ans.nilai,
              kecepatanHabis: f,
              kehabisan: true,
            },
          });
        } else if (
          q.kode === 'PEMINTA_TAK_TERLAYANI' &&
          typeof ans.nilai === 'number'
        ) {
          await tx.evaluasiItem.update({
            where: { id: item.id },
            data: { pemintaTakTerlayani: Math.max(0, Math.round(ans.nilai)) },
          });
        } else if (
          q.kode === 'KELUHAN_HARGA' &&
          typeof ans.nilai === 'string'
        ) {
          await tx.evaluasiItem.update({
            where: { id: item.id },
            data: { keluhanHarga: ans.nilai as KeluhanHarga },
          });
        } else if (
          q.kode === 'KENDALA_TAMBAH' &&
          typeof ans.nilai === 'string'
        ) {
          await tx.evaluasiItem.update({
            where: { id: item.id },
            data: { kendalaTambah: ans.nilai as KendalaTambah },
          });
        }
      }

      await tx.sesiPertanyaan.update({
        where: { id: sesi.id },
        data: { status: StatusSesiPertanyaan.DIJAWAB },
      });

      if (this.auditService) {
        await this.auditService.append(
          {
            warungId: evaluasi.warungId,
            actorType: 'user',
            actorId: actor.id,
            aksi: 'evaluasi.kuesioner_dijawab',
            entitas: 'sesi_pertanyaan',
            entitasId: sesi.id,
            detail: { count: dto.jawaban.length },
          },
          tx,
        );
      }
    });

    await this.computeSuggestionsForEvaluation(evaluasi.id);
    return this.getEvaluation(evaluasi.id);
  }

  /**
   * Deterministic BE-01..BE-08 calculation across the 3..5 same-day-type window.
   */
  async computeSuggestionsForEvaluation(evaluasiId: string) {
    const ev = await this.prisma.evaluasiHarian.findUnique({
      where: { id: evaluasiId },
      include: {
        warung: true,
        items: { include: { menu: true } },
      },
    });
    if (!ev) return;

    const langkahPorsi = ev.warung?.langkahPorsi ?? 1;
    const bufferPersen = ev.warung?.bufferPersen ?? 10;
    const stepHargaRp = await this.pengaturan.get('step_harga_rp');

    let anyDataKurang = false;
    await this.prisma.saranPenyesuaian.deleteMany({
      where: { evaluasiId: ev.id, status: StatusSaranPenyesuaian.DRAF },
    });

    for (const item of ev.items) {
      const historyRows = await this.prisma.evaluasiItem.findMany({
        where: {
          menuId: item.menuId,
          evaluasi: {
            tipeHari: ev.tipeHari,
            tanggal: { lte: ev.tanggal },
          },
        },
        include: { evaluasi: { select: { tanggal: true } } },
        orderBy: { evaluasi: { tanggal: 'desc' } },
        take: 5,
      });

      if (historyRows.length < 3) {
        anyDataKurang = true;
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
        kecepatanHabis: h.kecepatanHabis !== null ? Number(h.kecepatanHabis) : null,
        pemintaTakTerlayani: h.pemintaTakTerlayani,
        keluhanHarga: h.keluhanHarga,
        kendalaTambah: h.kendalaTambah,
      }));

      // Previous suggestion for oscillation damping (FR-KTS-05)
      const prevSaran = await this.prisma.saranPenyesuaian.findFirst({
        where: {
          menuId: item.menuId,
          jenis: JenisSaranPenyesuaian.KUANTITAS,
          evaluasiId: { not: ev.id },
        },
        orderBy: { dibuatPada: 'desc' },
      });

      const qtyResult = this.calculateNextPortions(window, {
        langkahPorsi,
        bufferPersen,
        kapasitasPorsi: item.menu.kapasitasPorsi,
        prevSaran: prevSaran
          ? {
              nilaiLama: Number(prevSaran.nilaiLama),
              nilaiBaru: Number(prevSaran.nilaiBaru),
            }
          : null,
      });

      if (qtyResult.porsiBerikut !== item.porsiDisiapkan) {
        await this.prisma.saranPenyesuaian.create({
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
      }

      // Price signal BE-06..07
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
      try {
        await this.hppService.hitung({
          menuIds: [item.menuId],
          persistSnapshot: false,
        });
      } catch {
        hppComplete = false;
      }

      const priceSignal = this.evaluatePriceSignal(window, {
        hargaLama: Number(item.menu.hargaJual),
        stepHargaRp,
        hargaAcuanPesaing: item.menu.hargaAcuanPesaing
          ? Number(item.menu.hargaAcuanPesaing)
          : null,
        hasRecentPriceChange: Boolean(recentPriceChange),
        hasRecentRejection: Boolean(recentPriceRejection),
        hppComplete,
      });

      if (priceSignal.kekuatan !== 'TIDAK_ADA' && priceSignal.hargaBaru) {
        const hargaLama = Number(item.menu.hargaJual);
        const hargaBaru = priceSignal.hargaBaru;
        await this.prisma.$transaction(async (tx) => {
          const perm = await tx.permintaanUbahHarga.create({
            data: {
              menuId: item.menuId,
              hargaLama,
              hargaBaru,
              marginBaruPct: 0,
              alasan: priceSignal.alasan,
              status: StatusPermintaanUbahHarga.menunggu_approval,
            },
          });

          const approval = await this.approvalService.requestApprovalInTx(tx, {
            jenis: JenisApproval.ubah_harga,
            targetTipe: 'permintaan_ubah_harga',
            targetId: perm.id,
            payload: {
              permintaanId: perm.id,
              menuId: item.menuId,
              hargaLama,
              hargaBaru,
              dasarEvaluasi: priceSignal.dasar,
            },
          });

          await tx.saranPenyesuaian.create({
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
      }
    }

    await this.prisma.evaluasiHarian.update({
      where: { id: ev.id },
      data: {
        status: anyDataKurang
          ? StatusEvaluasi.DATA_KURANG
          : StatusEvaluasi.SELESAI,
      },
    });
  }

  /**
   * Pure deterministic BE-04 calculation (exported for EV-H tests).
   */
  calculateNextPortions(
    window: HistoryWindowRow[],
    opts: {
      langkahPorsi: number;
      bufferPersen: number;
      kapasitasPorsi?: number | null;
      prevSaran?: { nilaiLama: number; nilaiBaru: number } | null;
    },
  ) {
    const dLast = window[0].porsiDisiapkan;
    const qValues = window.map((w) =>
      w.kehabisan ? w.porsiTerjual + w.pemintaTakTerlayani : w.porsiTerjual,
    );
    const avgQ = qValues.reduce((s, q) => s + q, 0) / qValues.length;
    const rawWithBuffer = avgQ * (1 + opts.bufferPersen / 100);
    const step = Math.max(1, opts.langkahPorsi);
    const stepped = Math.ceil(rawWithBuffer / step) * step;

    const minBound = Math.max(1, Math.ceil(0.75 * dLast));
    const maxBound = Math.max(minBound, Math.floor(1.25 * dLast));
    let porsiBerikut = Math.min(maxBound, Math.max(minBound, stepped));

    if (opts.kapasitasPorsi !== null && opts.kapasitasPorsi !== undefined) {
      porsiBerikut = Math.min(porsiBerikut, opts.kapasitasPorsi);
    }

    // Oscillation damping (FR-KTS-05)
    if (opts.prevSaran) {
      const prevDir = Math.sign(opts.prevSaran.nilaiBaru - opts.prevSaran.nilaiLama);
      const currDir = Math.sign(porsiBerikut - dLast);
      const diffRatio = dLast > 0 ? Math.abs(avgQ - dLast) / dLast : 0;
      if (prevDir !== 0 && currDir !== 0 && prevDir !== currDir && diffRatio <= 0.15) {
        porsiBerikut = dLast;
      }
    }

    const avgSellThrough =
      window.reduce((s, w) => s + w.sellThroughPersen, 0) / window.length;

    const alasan =
      porsiBerikut > dLast
        ? `Rata-rata permintaan teramati ${roundHalfUpDecimals(avgQ, 1)} porsi (> stok ${dLast}); disarankan naik ke ${porsiBerikut} porsi.`
        : porsiBerikut < dLast
          ? `Rata-rata sell-through ${roundHalfUpDecimals(avgSellThrough, 1)}% dengan sisa konsisten; disarankan turun ke ${porsiBerikut} porsi.`
          : `Porsi tetap ${dLast} porsi (dibatasi kapasitas atau peredam osilasi).`;

    return {
      porsiBerikut,
      alasan,
      dasar: {
        jumlahHari: window.length,
        avgQ: roundHalfUpDecimals(avgQ, 2),
        avgSellThrough: roundHalfUpDecimals(avgSellThrough, 1),
        dLast,
        minBound,
        maxBound,
      },
    };
  }

  /**
   * Pure deterministic BE-06..08 price signal evaluation (exported for EV-I tests).
   */
  evaluatePriceSignal(
    window: HistoryWindowRow[],
    opts: {
      hargaLama: number;
      stepHargaRp: number;
      hargaAcuanPesaing?: number | null;
      hasRecentPriceChange: boolean;
      hasRecentRejection: boolean;
      hppComplete: boolean;
    },
  ): {
    kekuatan: 'KUAT' | 'SEDANG' | 'TIDAK_ADA';
    hargaBaru: number | null;
    alasan: string;
    dasar: Record<string, unknown>;
  } {
    const empty = (reason: string) => ({
      kekuatan: 'TIDAK_ADA' as const,
      hargaBaru: null,
      alasan: reason,
      dasar: { jumlahHari: window.length, reason },
    });

    if (window.length < 3) return empty('Data hari sejenis kurang dari 3');
    if (opts.hasRecentPriceChange) return empty('Masa jeda 14 hari pasca perubahan harga');
    if (opts.hasRecentRejection) return empty('Usulan harga ditolak dalam 7 hari terakhir');
    if (!opts.hppComplete) return empty('HPP belum lengkap');
    if (window.some((w) => w.keluhanHarga === KeluhanHarga.BANYAK)) {
      return empty('Terdapat keluhan harga BANYAK');
    }

    const avgSellThrough =
      window.reduce((s, w) => s + w.sellThroughPersen, 0) / window.length;
    if (avgSellThrough < 90) {
      return empty('Rata-rata sell-through di bawah 90%');
    }

    const latestKendala =
      window.find((w) => w.kendalaTambah !== null)?.kendalaTambah ??
      KendalaTambah.TIDAK_TAHU;
    const isLimited =
      latestKendala === KendalaTambah.TERBATAS_BAHAN ||
      latestKendala === KendalaTambah.TERBATAS_KAPASITAS;
    const threshold = isLimited ? 0.6 : 0.4;

    const fastDays = window.filter(
      (w) => w.kehabisan && w.kecepatanHabis !== null && w.kecepatanHabis <= threshold,
    ).length;

    if (fastDays < 3) {
      return empty(`Hanya ${fastDays} hari habis cepat (ambang ${threshold})`);
    }

    const kekuatan = fastDays >= 4 ? ('KUAT' as const) : ('SEDANG' as const);
    const maxAllowed = Math.floor(opts.hargaLama * 1.1);
    let candidate = opts.hargaLama + opts.stepHargaRp;
    if (candidate > maxAllowed) {
      candidate =
        Math.floor(maxAllowed / opts.stepHargaRp) * opts.stepHargaRp;
    }
    if (
      opts.hargaAcuanPesaing !== null &&
      opts.hargaAcuanPesaing !== undefined &&
      candidate > opts.hargaAcuanPesaing
    ) {
      candidate =
        Math.floor(opts.hargaAcuanPesaing / opts.stepHargaRp) * opts.stepHargaRp;
    }

    if (candidate <= opts.hargaLama) {
      return empty('Kenaikan melebihi batas 10% atau harga acuan pesaing');
    }

    return {
      kekuatan,
      hargaBaru: candidate,
      alasan: `Menu habis cepat pada ${fastDays} dari ${window.length} hari sejenis (sell-through ${roundHalfUpDecimals(avgSellThrough, 1)}%, kendala ${latestKendala}).`,
      dasar: {
        jumlahHari: window.length,
        fastDays,
        threshold,
        avgSellThrough: roundHalfUpDecimals(avgSellThrough, 1),
        kendala: latestKendala,
        hargaLama: opts.hargaLama,
        hargaBaru: candidate,
      },
    };
  }

  /**
   * BE-09: Post-price-change monitoring after 5 same-type days.
   */
  async evaluatePostPriceImpact(menuId: string) {
    const monitor = await this.prisma.pemantauanHarga.findFirst({
      where: { menuId, status: 'DIPANTAU' },
      orderBy: { dibuatPada: 'desc' },
    });
    if (!monitor) return null;

    const afterItems = await this.prisma.evaluasiItem.findMany({
      where: {
        menuId,
        evaluasi: { tanggal: { gt: monitor.mulaiTanggal } },
      },
      include: { evaluasi: true },
      orderBy: { evaluasi: { tanggal: 'asc' } },
      take: 5,
    });

    if (afterItems.length < 5) return null;

    const avgSesudah =
      afterItems.reduce((s, i) => s + i.porsiTerjual, 0) / afterItems.length;
    const avgSellThrough =
      afterItems.reduce((s, i) => s + Number(i.sellThroughPersen), 0) /
      afterItems.length;
    const avgSebelum = Number(monitor.avgTerjualSebelum);

    const dropRatio =
      avgSebelum > 0 ? (avgSebelum - avgSesudah) / avgSebelum : 0;
    const shouldRevert = dropRatio >= 0.2 || avgSellThrough < 80;

    await this.prisma.pemantauanHarga.update({
      where: { id: monitor.id },
      data: {
        avgTerjualSesudah: roundHalfUpDecimals(avgSesudah, 2),
        status: shouldRevert ? 'USUL_TURUN' : 'BERTAHAN',
        catatan: shouldRevert
          ? `Penjualan turun ${roundHalfUpDecimals(dropRatio * 100, 1)}% (sell-through ${roundHalfUpDecimals(avgSellThrough, 1)}%)`
          : 'Harga baru bertahan dengan baik',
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
            alasan: `Pemantauan 5 hari: penjualan turun >= 20% atau sell-through < 80%; usul kembali ke harga Rp ${Number(monitor.hargaLama)}`,
            status: StatusPermintaanUbahHarga.menunggu_approval,
          },
        });
        const approval = await this.approvalService.requestApprovalInTx(tx, {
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

  async terapkanSaran(saranId: string, actorId: string) {
    const saran = await this.prisma.saranPenyesuaian.findUnique({
      where: { id: saranId },
    });
    if (!saran) {
      throw new DomainException('NOT_FOUND', 'Saran penyesuaian tidak ditemukan');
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

  async abaikanSaran(saranId: string, actorId: string) {
    const saran = await this.prisma.saranPenyesuaian.findUnique({
      where: { id: saranId },
    });
    if (!saran) {
      throw new DomainException('NOT_FOUND', 'Saran penyesuaian tidak ditemukan');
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

    return this.prisma.warung.update({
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
  }

  computeSellOutSpeed(
    jamHabis: string,
    jamBuka: string,
    jamTutup: string,
  ): number {
    const toMins = (t: string) => {
      const [h, m] = t.split(':').map(Number);
      return (h || 0) * 60 + (m || 0);
    };
    const open = toMins(jamBuka);
    const close = toMins(jamTutup);
    const soldOut = toMins(jamHabis);
    if (close <= open) return 1;
    const raw = (soldOut - open) / (close - open);
    return roundHalfUpDecimals(Math.min(1, Math.max(0, raw)), 3);
  }

  private inferDayType(date: Date): TipeHariEvaluasi {
    const day = date.getUTCDay();
    return day === 0 || day === 6
      ? TipeHariEvaluasi.AKHIR_PEKAN
      : TipeHariEvaluasi.KERJA;
  }
}
