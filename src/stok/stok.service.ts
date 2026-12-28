import { Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ReadCacheService } from '../common/cache/read-cache.service.js';
import { DomainException } from '../common/exceptions/domain.exception.js';
import { KuesionerService } from '../kuesioner/kuesioner.service.js';
import {
  addDays,
  diffDays,
  formatDateOnly,
  getJakartaDateString,
  parseDateOnly,
} from '../common/utils/date.util.js';
import {
  levenshteinSimilarity,
  roundHalfUp,
  roundHalfUpDecimals,
} from '../common/utils/math.util.js';
import {
  Prisma,
  SatuanDasar,
  StatusBatchStok,
  StatusImporStok,
  TipeImporStok,
  TipeMutasiStok,
} from '../generated/prisma/client.js';
import { PengaturanService } from '../pengaturan/pengaturan.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  buangKedaluwarsaSchema,
  createImporStokSchema,
  createMutasiSchema,
  imporRowInputSchema,
  konfirmasiImporSchema,
  updateImporRowSchema,
} from './stok.schemas.js';

export interface StagedImportRow {
  rowId: string;
  namaBahan: string;
  matchedBahanId: string | null;
  matchedBahanNama: string | null;
  matchType: 'exact' | 'alias' | 'fuzzy' | 'unmatched';
  matchScore: number;
  qtyInput: number;
  satuanInput: string;
  qtyDasar: number | null;
  satuanDasar: SatuanDasar | null;
  hargaTotal: number;
  hargaPerSatuanDasar: number | null;
  tglMasuk: string;
  tglKedaluwarsa: string | null;
  kedaluwarsaEstimasi: boolean;
  confidence: number | null;
  perluCek: boolean;
  accepted: boolean;
  flags: string[];
  warnings: string[];
  untrustedText?: { origin: 'upload'; text: string };
}

interface StagedImportPayload {
  rows: StagedImportRow[];
  duplicateSuspected: boolean;
  error?: string | null;
  injectionDetected?: boolean;
}

const STANDARD_UNIT_CONVERSIONS: Record<
  SatuanDasar,
  Record<string, number>
> = {
  gram: { g: 1, gr: 1, gram: 1, kg: 1000, kilogram: 1000, mg: 0.001, ons: 100 },
  ml: { ml: 1, mililiter: 1, l: 1000, liter: 1000 },
  pcs: { pcs: 1, buah: 1, butir: 1, biji: 1, ekor: 1, lusin: 12, kodi: 20 },
};

@Injectable()
export class StokService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pengaturan: PengaturanService,
    @Optional() private readonly kuesionerService?: KuesionerService,
    @Optional() private readonly readCache?: ReadCacheService,
  ) {}

  async createImpor(
    dto: z.infer<typeof createImporStokSchema>,
    penggunaId: string,
    warungId?: string | null,
  ) {
    let rawRows = dto.rows ?? [];
    if (dto.tipe === 'csv' && dto.csvText) {
      rawRows = this.parseCsvRows(dto.csvText);
    }

    if (rawRows.length === 0) {
      throw new DomainException(
        'VALIDATION_FAILED',
        'Minimal satu baris item diperlukan untuk impor stok',
      );
    }
    if (rawRows.length > 5000) {
      throw new DomainException(
        'VALIDATION_FAILED',
        'Maksimal 5.000 baris per impor CSV',
      );
    }

    const stagedRows: StagedImportRow[] = [];
    for (const raw of rawRows) {
      stagedRows.push(await this.stageRow(raw, dto.tglNota, warungId));
    }

    const duplicateSuspected = await this.checkDuplicateImport(dto);
    const payload: StagedImportPayload = {
      rows: stagedRows,
      duplicateSuspected,
    };

    const created = await this.prisma.imporStok.create({
      data: {
        penggunaId,
        tipe: dto.tipe as TipeImporStok,
        fileUrl: dto.fileUrl ?? null,
        nomorNota: dto.nomorNota ?? null,
        supplierId: dto.supplierId ?? null,
        totalNota: dto.totalNota ?? null,
        tglNota: dto.tglNota ? parseDateOnly(dto.tglNota) : null,
        hasilEkstraksi: payload as unknown as Prisma.InputJsonValue,
        status: StatusImporStok.menunggu_konfirmasi,
      },
    });

    return this.formatImporResponse(created);
  }

  async createPendingNotaImpor(params: {
    penggunaId: string;
    fileUrl?: string | null;
    nomorNota?: string;
    supplierId?: string;
    tglNota?: string;
  }) {
    const payload: StagedImportPayload = {
      rows: [],
      duplicateSuspected: false,
      error: null,
    };

    const created = await this.prisma.imporStok.create({
      data: {
        penggunaId: params.penggunaId,
        tipe: TipeImporStok.foto_nota,
        fileUrl: params.fileUrl ?? null,
        nomorNota: params.nomorNota ?? null,
        supplierId: params.supplierId ?? null,
        tglNota: params.tglNota ? parseDateOnly(params.tglNota) : null,
        hasilEkstraksi: payload as unknown as Prisma.InputJsonValue,
        status: StatusImporStok.diproses,
      },
    });

    return this.formatImporResponse(created);
  }

  async completePendingNotaImpor(
    imporId: string,
    params: {
      rows: z.infer<typeof imporRowInputSchema>[];
      tglNota?: string;
      nomorNota?: string;
      supplierId?: string;
      injectionDetected?: boolean;
    },
  ) {
    const stagedRows: StagedImportRow[] = [];
    for (const raw of params.rows) {
      stagedRows.push(await this.stageRow(raw, params.tglNota));
    }

    const duplicateSuspected = await this.checkDuplicateImport({
      tipe: 'foto_nota',
      nomorNota: params.nomorNota,
      supplierId: params.supplierId,
      tglNota: params.tglNota,
    });

    const payload: StagedImportPayload = {
      rows: stagedRows,
      duplicateSuspected,
      error: null,
      ...(params.injectionDetected ? { injectionDetected: true } : {}),
    };

    const updated = await this.prisma.imporStok.update({
      where: { id: imporId },
      data: {
        hasilEkstraksi: payload as unknown as Prisma.InputJsonValue,
        status: StatusImporStok.menunggu_konfirmasi,
        version: { increment: 1 },
      },
    });

    return this.formatImporResponse(updated);
  }

  async failPendingNotaImpor(imporId: string, errorMessage: string) {
    const payload: StagedImportPayload = {
      rows: [],
      duplicateSuspected: false,
      error: errorMessage,
    };

    const updated = await this.prisma.imporStok.update({
      where: { id: imporId },
      data: {
        hasilEkstraksi: payload as unknown as Prisma.InputJsonValue,
        status: StatusImporStok.ditolak,
        version: { increment: 1 },
      },
    });

    return this.formatImporResponse(updated);
  }

  async getImpor(id: string, warungId?: string | null) {
    const impor = await this.prisma.imporStok.findUnique({
      where: { id },
      include: { pengguna: { select: { warungId: true } } },
    });
    if (!impor) {
      throw new DomainException('NOT_FOUND', 'Impor stok tidak ditemukan');
    }
    if (warungId && impor.pengguna?.warungId !== warungId) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Impor stok bukan milik warung ini',
      );
    }
    return this.formatImporResponse(impor);
  }

  async updateImporRow(
    id: string,
    rowId: string,
    dto: z.infer<typeof updateImporRowSchema>,
    warungId?: string | null,
  ) {
    const impor = await this.prisma.imporStok.findUnique({
      where: { id },
      include: { pengguna: { select: { warungId: true } } },
    });
    if (!impor) {
      throw new DomainException('NOT_FOUND', 'Impor stok tidak ditemukan');
    }
    if (warungId && impor.pengguna?.warungId !== warungId) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Impor stok bukan milik warung ini',
      );
    }
    if (impor.status !== StatusImporStok.menunggu_konfirmasi) {
      throw new DomainException(
        'STATE_CONFLICT',
        'Impor tidak dapat diubah pada status saat ini',
      );
    }

    const payload = impor.hasilEkstraksi as unknown as StagedImportPayload;
    const idx = payload.rows.findIndex((r) => r.rowId === rowId);
    if (idx === -1) {
      throw new DomainException('NOT_FOUND', 'Baris impor tidak ditemukan');
    }

    const prev = payload.rows[idx];
    const updatedInput: z.infer<typeof imporRowInputSchema> = {
      rowId: prev.rowId,
      namaBahan: dto.namaBahan ?? prev.namaBahan,
      bahanId: dto.bahanId ?? prev.matchedBahanId ?? undefined,
      qty: dto.qty ?? prev.qtyInput,
      satuan: dto.satuan ?? prev.satuanInput,
      hargaTotal: dto.hargaTotal ?? prev.hargaTotal,
      tglMasuk: dto.tglMasuk ?? prev.tglMasuk,
      tglKedaluwarsa:
        dto.tglKedaluwarsa !== undefined
          ? dto.tglKedaluwarsa
          : prev.tglKedaluwarsa,
      confidence: prev.confidence ?? undefined,
      rawText: prev.untrustedText?.text,
    };

    const restaged = await this.stageRow(updatedInput, undefined, warungId);
    if (dto.accepted !== undefined) {
      restaged.accepted = dto.accepted;
    } else if (
      dto.namaBahan !== undefined ||
      dto.bahanId !== undefined ||
      dto.qty !== undefined ||
      dto.satuan !== undefined ||
      dto.hargaTotal !== undefined ||
      dto.tglKedaluwarsa !== undefined
    ) {
      restaged.accepted = true;
    }

    payload.rows[idx] = restaged;

    const updated = await this.prisma.imporStok.update({
      where: { id },
      data: {
        hasilEkstraksi: payload as unknown as Prisma.InputJsonValue,
        version: { increment: 1 },
      },
    });

    return this.formatImporResponse(updated);
  }

  async konfirmasiImpor(
    id: string,
    dto: z.infer<typeof konfirmasiImporSchema>,
    actor: { id: string; role: string; runId?: string; warungId?: string | null },
  ) {
    const impor = await this.prisma.imporStok.findUnique({
      where: { id },
      include: { pengguna: { select: { warungId: true } } },
    });
    if (!impor) {
      throw new DomainException('NOT_FOUND', 'Impor stok tidak ditemukan');
    }
    if (actor.warungId && impor.pengguna?.warungId !== actor.warungId) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Impor stok bukan milik warung ini',
      );
    }
    if (impor.status !== StatusImporStok.menunggu_konfirmasi) {
      throw new DomainException(
        'STATE_CONFLICT',
        `Impor berada pada status ${impor.status}`,
      );
    }

    const payload = impor.hasilEkstraksi as unknown as StagedImportPayload;

    if (payload.duplicateSuspected && !dto.overrideDuplicate) {
      throw new DomainException(
        'DUPLICATE_SUSPECTED',
        'Terindikasi duplikasi nota/impor dalam 7 hari terakhir; set overrideDuplicate = true untuk melanjutkan',
      );
    }

    for (const row of payload.rows) {
      if (row.flags.includes('UNIT_UNKNOWN')) {
        throw new DomainException(
          'UNIT_UNKNOWN',
          `Satuan '${row.satuanInput}' pada '${row.namaBahan}' belum memiliki konversi`,
          { rowId: row.rowId },
        );
      }
      if (row.flags.includes('INGREDIENT_UNMATCHED')) {
        throw new DomainException(
          'INGREDIENT_UNMATCHED',
          `Bahan '${row.namaBahan}' belum cocok dengan master bahan`,
          { rowId: row.rowId },
        );
      }
      if (row.flags.includes('EXPIRY_IN_PAST')) {
        throw new DomainException(
          'EXPIRY_IN_PAST',
          `Tanggal kedaluwarsa '${row.namaBahan}' sudah lewat`,
          { rowId: row.rowId },
        );
      }
      if (row.flags.length > 0 || (row.perluCek && !row.accepted)) {
        throw new DomainException(
          'VALIDATION_FAILED',
          `Baris '${row.namaBahan}' masih memerlukan konfirmasi atau perbaikan`,
          { rowId: row.rowId, flags: row.flags, perluCek: row.perluCek },
        );
      }
    }

    const actorType = actor.role === 'agen' ? 'agent' : 'user';

    return this.prisma.$transaction(async (tx) => {
      const createdBatches = [];
      for (const row of payload.rows) {
        if (!row.matchedBahanId || row.qtyDasar === null || row.hargaPerSatuanDasar === null) {
          throw new DomainException(
            'VALIDATION_FAILED',
            `Data baris '${row.namaBahan}' tidak lengkap`,
          );
        }

        const batch = await tx.batchStok.create({
          data: {
            bahanId: row.matchedBahanId,
            imporId: impor.id,
            qtyAwal: row.qtyDasar,
            qtySisa: row.qtyDasar,
            hargaPerSatuanDasar: row.hargaPerSatuanDasar,
            tglMasuk: parseDateOnly(row.tglMasuk),
            tglKedaluwarsa: row.tglKedaluwarsa
              ? parseDateOnly(row.tglKedaluwarsa)
              : null,
            kedaluwarsaEstimasi: row.kedaluwarsaEstimasi,
            status: StatusBatchStok.aktif,
            supplierId: impor.supplierId,
          },
        });

        await tx.mutasiStok.create({
          data: {
            batchId: batch.id,
            tipe: TipeMutasiStok.masuk,
            qty: row.qtyDasar,
            referensiTipe: 'impor_stok',
            referensiId: impor.id,
            actorType,
            actorId: actor.id,
            runId: actor.runId ?? null,
          },
        });

        createdBatches.push(batch);
      }

      const updatedImpor = await tx.imporStok.update({
        where: { id: impor.id },
        data: {
          status: StatusImporStok.dikonfirmasi,
          version: { increment: 1 },
        },
      });

      const confirmedBahanIds = Array.from(
        new Set(createdBatches.map((b) => b.bahanId)),
      );
      const preProductionSession = this.kuesionerService
        ? await this.kuesionerService.createPreProductionSessionForImpor(
            impor.id,
            confirmedBahanIds,
            tx,
          )
        : null;

      return {
        impor: updatedImpor,
        batches: createdBatches,
        preProductionSession,
      };
    });
  }

  async tolakImpor(id: string, warungId?: string | null) {
    const impor = await this.prisma.imporStok.findUnique({
      where: { id },
      include: { pengguna: { select: { warungId: true } } },
    });
    if (!impor) {
      throw new DomainException('NOT_FOUND', 'Impor stok tidak ditemukan');
    }
    if (warungId && impor.pengguna?.warungId !== warungId) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Impor stok bukan milik warung ini',
      );
    }
    if (impor.status !== StatusImporStok.menunggu_konfirmasi) {
      throw new DomainException(
        'STATE_CONFLICT',
        `Impor berada pada status ${impor.status}`,
      );
    }

    return this.prisma.imporStok.update({
      where: { id },
      data: {
        status: StatusImporStok.ditolak,
        version: { increment: 1 },
      },
    });
  }

  async getStokSummary(tanggal?: string, warungId?: string | null) {
    const targetDateStr = tanggal ?? getJakartaDateString();
    const load = async () => {
      const targetDate = parseDateOnly(targetDateStr);

      const bahanList = await this.prisma.bahan.findMany({
        where: { aktif: true, ...(warungId ? { warungId } : {}) },
        include: {
          batches: {
            where: {
              status: StatusBatchStok.aktif,
              qtySisa: { gt: 0 },
              OR: [
                { tglKedaluwarsa: null },
                { tglKedaluwarsa: { gte: targetDate } },
              ],
            },
            orderBy: [{ tglKedaluwarsa: 'asc' }, { tglMasuk: 'asc' }],
          },
        },
        orderBy: { nama: 'asc' },
      });

      return {
        tanggal: targetDateStr,
        items: bahanList.map((b) => {
          const totalTersedia = b.batches.reduce(
            (sum, batch) => sum + Number(batch.qtySisa),
            0,
          );
          return {
            bahanId: b.id,
            nama: b.nama,
            satuanDasar: b.satuanDasar,
            stokMinimum: Number(b.stokMinimum),
            totalTersedia: roundHalfUpDecimals(totalTersedia, 3),
            jumlahBatch: b.batches.length,
          };
        }),
      };
    };

    if (!this.readCache) return load();
    return this.readCache.getOrSet(
      { namespace: 'stok_summary', warungId, key: targetDateStr },
      load,
    );
  }

  async listBatches(kedaluwarsaDalamHari?: number, warungId?: string | null) {
    const todayStr = getJakartaDateString();
    const load = () => {
      const where: Prisma.BatchStokWhereInput = {
        status: StatusBatchStok.aktif,
        qtySisa: { gt: 0 },
        ...(warungId ? { bahan: { warungId } } : {}),
      };

      if (kedaluwarsaDalamHari !== undefined) {
        const limitStr = addDays(todayStr, kedaluwarsaDalamHari);
        where.tglKedaluwarsa = {
          not: null,
          lte: parseDateOnly(limitStr),
        };
      }

      return this.prisma.batchStok.findMany({
        where,
        include: { bahan: true, supplier: true },
        orderBy: [{ tglKedaluwarsa: 'asc' }, { tglMasuk: 'asc' }, { id: 'asc' }],
      });
    };

    if (!this.readCache) return load();
    return this.readCache.getOrSet(
      {
        namespace: 'stok_batches',
        warungId,
        key: `${todayStr}:${kedaluwarsaDalamHari ?? 'all'}`,
      },
      load,
    );
  }

  async createMutasiManual(
    dto: z.infer<typeof createMutasiSchema>,
    actor: { id: string; role: string; runId?: string; warungId?: string | null },
  ) {
    if (dto.tipe === 'koreksi' && !dto.alasan) {
      throw new DomainException(
        'VALIDATION_FAILED',
        'Mutasi koreksi wajib menyertakan alasan',
      );
    }

    const ambangAlert = await this.pengaturan.get('ambang_alert_koreksi_rp');

    return this.prisma.$transaction(async (tx) => {
      const batch = await tx.batchStok.findUnique({
        where: { id: dto.batchId },
        include: { bahan: { select: { warungId: true } } },
      });
      if (!batch) {
        throw new DomainException('NOT_FOUND', 'Batch stok tidak ditemukan');
      }
      if (actor.warungId && batch.bahan?.warungId !== actor.warungId) {
        throw new DomainException(
          'FORBIDDEN_ROLE',
          'Batch stok bukan milik warung ini',
        );
      }

      const delta =
        dto.tipe === 'koreksi' ? dto.qty : -Math.abs(dto.qty);
      const nextQty = Number(batch.qtySisa) + delta;

      if (nextQty < 0) {
        throw new DomainException(
          'INSUFFICIENT_STOCK',
          'Qty sisa batch tidak boleh negatif',
          { batchId: batch.id, qtySisa: Number(batch.qtySisa), requestedDelta: delta },
        );
      }

      const nextStatus =
        dto.tipe === 'buang' && nextQty === 0
          ? StatusBatchStok.dibuang
          : nextQty === 0
            ? StatusBatchStok.habis
            : batch.status;

      const updatedBatch = await tx.batchStok.update({
        where: { id: batch.id },
        data: {
          qtySisa: roundHalfUpDecimals(nextQty, 4),
          status: nextStatus,
          version: { increment: 1 },
        },
      });

      const mutasi = await tx.mutasiStok.create({
        data: {
          batchId: batch.id,
          tipe: dto.tipe as TipeMutasiStok,
          qty: delta,
          alasan: dto.alasan ?? null,
          actorType: actor.role === 'agen' ? 'agent' : 'user',
          actorId: actor.id,
          runId: actor.runId ?? null,
        },
      });

      const nilaiRp = roundHalfUp(
        Math.abs(delta) * Number(batch.hargaPerSatuanDasar),
      );
      const ownerAlert = dto.tipe === 'koreksi' && nilaiRp > ambangAlert;

      return { batch: updatedBatch, mutasi, nilaiRp, ownerAlert };
    });
  }

  async buangKedaluwarsa(
    dto: z.infer<typeof buangKedaluwarsaSchema>,
    actor: { id: string; role: string; runId?: string; warungId?: string | null },
  ) {
    return this.prisma.$transaction(async (tx) => {
      let totalNilaiRp = 0;
      const disposed = [];

      for (const batchId of dto.batchIds) {
        const batch = await tx.batchStok.findUnique({
          where: { id: batchId },
          include: { bahan: { select: { warungId: true } } },
        });
        if (!batch) {
          throw new DomainException('NOT_FOUND', `Batch ${batchId} tidak ditemukan`);
        }
        if (actor.warungId && batch.bahan?.warungId !== actor.warungId) {
          throw new DomainException(
            'FORBIDDEN_ROLE',
            'Batch stok bukan milik warung ini',
          );
        }
        const sisa = Number(batch.qtySisa);
        if (sisa <= 0) continue;

        totalNilaiRp += roundHalfUp(sisa * Number(batch.hargaPerSatuanDasar));

        const updated = await tx.batchStok.update({
          where: { id: batch.id },
          data: {
            qtySisa: 0,
            status: StatusBatchStok.dibuang,
            version: { increment: 1 },
          },
        });

        await tx.mutasiStok.create({
          data: {
            batchId: batch.id,
            tipe: TipeMutasiStok.buang,
            qty: -sisa,
            alasan: dto.alasan ?? 'Pembuangan batch kedaluwarsa',
            actorType: actor.role === 'agen' ? 'agent' : 'user',
            actorId: actor.id,
            runId: actor.runId ?? null,
          },
        });

        disposed.push(updated);
      }

      return { disposedCount: disposed.length, totalNilaiRp, batches: disposed };
    });
  }

  /**
   * FEFO consumption inside a Prisma transaction (BR-13, BR-14).
   */
  async consumeFefoInTx(
    tx: Prisma.TransactionClient,
    requirements: Array<{ bahanId: string; qtyNeeded: number }>,
    opts: {
      serviceDateStr: string;
      menuHarianId?: string;
      referensiTipe?: string;
      referensiId?: string;
      allowPartial?: boolean;
      actorId: string;
      actorType: string;
      runId?: string;
    },
  ) {
    const serviceDate = parseDateOnly(opts.serviceDateStr);
    const shortfalls: Array<{ bahanId: string; needed: number; available: number; shortfall: number }> = [];
    const mutations = [];

    for (const req of requirements) {
      if (req.qtyNeeded <= 0) continue;

      // Lock eligible batches in FEFO order: expiry ASC, receive date ASC, id ASC
      const batches = await tx.$queryRaw<
        Array<{
          id: string;
          qty_sisa: Prisma.Decimal;
          harga_per_satuan_dasar: Prisma.Decimal;
        }>
      >`
        SELECT id, qty_sisa, harga_per_satuan_dasar
        FROM batch_stok
        WHERE bahan_id = ${req.bahanId}::uuid
          AND status = 'aktif'
          AND qty_sisa > 0
          AND (tgl_kedaluwarsa IS NULL OR tgl_kedaluwarsa >= ${serviceDate}::date)
        ORDER BY tgl_kedaluwarsa ASC NULLS LAST, tgl_masuk ASC, id ASC
        FOR UPDATE
      `;

      const available = batches.reduce((s, b) => s + Number(b.qty_sisa), 0);
      if (available < req.qtyNeeded && !opts.allowPartial) {
        shortfalls.push({
          bahanId: req.bahanId,
          needed: roundHalfUpDecimals(req.qtyNeeded, 3),
          available: roundHalfUpDecimals(available, 3),
          shortfall: roundHalfUpDecimals(req.qtyNeeded - available, 3),
        });
        continue;
      }

      let remaining = req.qtyNeeded;
      for (const batch of batches) {
        if (remaining <= 0) break;
        const batchSisa = Number(batch.qty_sisa);
        const take = Math.min(batchSisa, remaining);
        const nextSisa = roundHalfUpDecimals(batchSisa - take, 4);

        await tx.batchStok.update({
          where: { id: batch.id },
          data: {
            qtySisa: nextSisa,
            status: nextSisa === 0 ? StatusBatchStok.habis : StatusBatchStok.aktif,
            version: { increment: 1 },
          },
        });

        const mutasi = await tx.mutasiStok.create({
          data: {
            batchId: batch.id,
            tipe: TipeMutasiStok.pakai,
            qty: -take,
            referensiTipe: opts.referensiTipe ?? null,
            referensiId: opts.referensiId ?? null,
            menuHarianId: opts.menuHarianId ?? null,
            actorType: opts.actorType,
            actorId: opts.actorId,
            runId: opts.runId ?? null,
          },
        });
        mutations.push(mutasi);
        remaining = roundHalfUpDecimals(remaining - take, 4);
      }
    }

    if (shortfalls.length > 0) {
      throw new DomainException(
        'INSUFFICIENT_STOCK',
        'Stok tidak mencukupi untuk memenuhi kebutuhan',
        { shortfalls },
      );
    }

    return mutations;
  }

  private async stageRow(
    raw: z.infer<typeof imporRowInputSchema>,
    defaultDateStr?: string,
    warungId?: string | null,
  ): Promise<StagedImportRow> {
    const flags: string[] = [];
    const warnings: string[] = [];
    const tglMasuk = raw.tglMasuk ?? defaultDateStr ?? getJakartaDateString();

    const matched = await this.matchBahan(raw.namaBahan, raw.bahanId, warungId);
    if (!matched.bahan) {
      flags.push('INGREDIENT_UNMATCHED');
    } else if (matched.matchType === 'fuzzy') {
      warnings.push('FUZZY_MATCH_CONFIRM');
    }

    let qtyDasar: number | null = null;
    let satuanDasar: SatuanDasar | null = null;
    let hargaPerSatuanDasar: number | null = null;

    if (matched.bahan) {
      satuanDasar = matched.bahan.satuanDasar;
      const factor = await this.resolveUnitFactor(
        matched.bahan.id,
        matched.bahan.satuanDasar,
        raw.satuan,
      );
      if (factor === null) {
        flags.push('UNIT_UNKNOWN');
      } else {
        qtyDasar = roundHalfUpDecimals(raw.qty * factor, 4);
        hargaPerSatuanDasar =
          qtyDasar > 0 ? roundHalfUpDecimals(raw.hargaTotal / qtyDasar, 4) : 0;
      }
    }

    let tglKedaluwarsa = raw.tglKedaluwarsa ?? null;
    let kedaluwarsaEstimasi = false;

    if (!tglKedaluwarsa && matched.bahan) {
      if (matched.bahan.umurSimpanDefaultHari) {
        tglKedaluwarsa = addDays(
          tglMasuk,
          matched.bahan.umurSimpanDefaultHari,
        );
        kedaluwarsaEstimasi = true;
      } else {
        flags.push('EXPIRY_REQUIRED');
      }
    }

    if (tglKedaluwarsa) {
      const daysDiff = diffDays(tglMasuk, tglKedaluwarsa);
      if (daysDiff < 0) {
        flags.push('EXPIRY_IN_PAST');
      } else if (
        matched.bahan?.umurSimpanDefaultHari &&
        daysDiff > matched.bahan.umurSimpanDefaultHari * 2
      ) {
        warnings.push('EXPIRY_BEYOND_TWICE_DEFAULT');
      }
    }

    const confidence = raw.confidence ?? null;
    const perluCek = confidence !== null && confidence < 0.8;

    return {
      rowId: raw.rowId ?? randomUUID(),
      namaBahan: raw.namaBahan,
      matchedBahanId: matched.bahan?.id ?? null,
      matchedBahanNama: matched.bahan?.nama ?? null,
      matchType: matched.matchType,
      matchScore: matched.score,
      qtyInput: raw.qty,
      satuanInput: raw.satuan,
      qtyDasar,
      satuanDasar,
      hargaTotal: raw.hargaTotal,
      hargaPerSatuanDasar,
      tglMasuk,
      tglKedaluwarsa,
      kedaluwarsaEstimasi,
      confidence,
      perluCek,
      accepted: !perluCek && matched.matchType !== 'fuzzy',
      flags,
      warnings,
      ...(raw.rawText
        ? { untrustedText: { origin: 'upload' as const, text: raw.rawText } }
        : {}),
    };
  }

  private async matchBahan(
    namaBahan: string,
    explicitId?: string,
    warungId?: string | null,
  ) {
    if (explicitId) {
      const b = await this.prisma.bahan.findUnique({ where: { id: explicitId } });
      if (b && (!warungId || b.warungId === warungId)) {
        return { bahan: b, matchType: 'exact' as const, score: 1 };
      }
    }

    const allBahan = await this.prisma.bahan.findMany({
      where: { aktif: true, ...(warungId ? { warungId } : {}) },
      include: { aliases: true },
    });

    const target = namaBahan.trim().toLowerCase();

    for (const b of allBahan) {
      if (b.nama.trim().toLowerCase() === target) {
        return { bahan: b, matchType: 'exact' as const, score: 1 };
      }
    }

    for (const b of allBahan) {
      if (b.aliases.some((a) => a.alias.trim().toLowerCase() === target)) {
        return { bahan: b, matchType: 'alias' as const, score: 1 };
      }
    }

    let best: (typeof allBahan)[number] | null = null;
    let bestScore = 0;
    for (const b of allBahan) {
      const score = levenshteinSimilarity(target, b.nama);
      if (score >= 0.85 && score > bestScore) {
        best = b;
        bestScore = score;
      }
    }

    if (best) {
      return {
        bahan: best,
        matchType: 'fuzzy' as const,
        score: roundHalfUpDecimals(bestScore, 3),
      };
    }

    return { bahan: null, matchType: 'unmatched' as const, score: 0 };
  }

  private async resolveUnitFactor(
    bahanId: string,
    satuanDasar: SatuanDasar,
    satuanInput: string,
  ): Promise<number | null> {
    const unit = satuanInput.trim().toLowerCase();
    const std = STANDARD_UNIT_CONVERSIONS[satuanDasar][unit];
    if (std !== undefined) return std;

    const custom = await this.prisma.konversiSatuan.findUnique({
      where: { bahanId_satuan: { bahanId, satuan: unit } },
    });
    return custom ? Number(custom.faktorKeDasar) : null;
  }

  private async checkDuplicateImport(
    dto: z.infer<typeof createImporStokSchema>,
  ): Promise<boolean> {
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    if (dto.supplierId && dto.nomorNota) {
      const dupByInvoice = await this.prisma.imporStok.findFirst({
        where: {
          supplierId: dto.supplierId,
          nomorNota: dto.nomorNota,
          status: { not: StatusImporStok.ditolak },
          dibuatPada: { gte: sevenDaysAgo },
        },
        select: { id: true },
      });
      if (dupByInvoice) return true;
    }

    if (dto.totalNota !== undefined && dto.tglNota) {
      const dupByTotal = await this.prisma.imporStok.findFirst({
        where: {
          totalNota: dto.totalNota,
          tglNota: parseDateOnly(dto.tglNota),
          status: { not: StatusImporStok.ditolak },
          dibuatPada: { gte: sevenDaysAgo },
        },
        select: { id: true },
      });
      if (dupByTotal) return true;
    }

    return false;
  }

  private parseCsvRows(csvText: string): Array<z.infer<typeof imporRowInputSchema>> {
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (lines.length <= 1) return [];

    // Expect header: nama_bahan,qty,satuan,harga_beli,tgl_kedaluwarsa
    return lines.slice(1).map((line) => {
      const cols = line.split(',').map((c) => c.trim());
      return {
        namaBahan: cols[0] ?? '',
        qty: Number(cols[1] ?? 0),
        satuan: cols[2] ?? '',
        hargaTotal: Number(cols[3] ?? 0),
        tglKedaluwarsa: cols[4] ? cols[4] : null,
        rawText: line,
      };
    });
  }

  private formatImporResponse(impor: {
    id: string;
    penggunaId: string;
    tipe: TipeImporStok;
    status: StatusImporStok;
    fileUrl?: string | null;
    nomorNota: string | null;
    supplierId: string | null;
    totalNota: Prisma.Decimal | null;
    tglNota: Date | null;
    hasilEkstraksi: Prisma.JsonValue;
    version: number;
    dibuatPada: Date;
  }) {
    const payload = impor.hasilEkstraksi as unknown as StagedImportPayload;
    return {
      id: impor.id,
      tipe: impor.tipe,
      status: impor.status,
      fileUrl: impor.fileUrl ?? null,
      nomorNota: impor.nomorNota,
      supplierId: impor.supplierId,
      totalNota: impor.totalNota ? Number(impor.totalNota) : null,
      tglNota: impor.tglNota ? formatDateOnly(impor.tglNota) : null,
      duplicateSuspected: payload?.duplicateSuspected ?? false,
      rows: payload?.rows ?? [],
      extractionError: payload?.error ?? null,
      version: impor.version,
      dibuatPada: impor.dibuatPada,
    };
  }
}
