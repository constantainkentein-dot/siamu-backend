import { Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import { DomainException } from '../common/exceptions/domain.exception.js';
import {
  KodePertanyaan,
  PeranPengguna,
  Prisma,
  SatuanDasar,
  StatusSesiPertanyaan,
} from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  KATALOG_PERTANYAAN,
  stripControlChars,
} from './katalog-pertanyaan.js';
import {
  JawabSesiDto,
  KODE_PERTANYAAN,
  KodePertanyaanType,
  NilaiJawabanTerisi,
  normalizeJawabanItems,
  PertanyaanItem,
  TIPE_PERTANYAAN,
} from './kuesioner.schemas.js';

const PII_KEYWORDS = [
  'nik',
  'ktp',
  'nomor telepon pelanggan',
  'no hp pelanggan',
  'alamat pelanggan',
  'email pelanggan',
  'password',
];

const HTML_TAG_REGEX = /<[^>]+>/;

@Injectable()
export class KuesionerService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly auditService?: AuditService,
  ) {}

  validateQuestions(
    questions: PertanyaanItem[],
    allowedCodes?: Set<KodePertanyaanType>,
  ): PertanyaanItem[] {
    if (questions.length > 5) {
      throw new DomainException(
        'VALIDATION_FAILED',
        'Maksimal 5 pertanyaan per ronde kuesioner',
      );
    }

    const validated: PertanyaanItem[] = [];
    for (const q of questions) {
      if (!KODE_PERTANYAAN.includes(q.kode)) {
        throw new DomainException(
          'VALIDATION_FAILED',
          `Kode pertanyaan '${q.kode}' tidak terdaftar di katalog`,
        );
      }
      if (!TIPE_PERTANYAAN.includes(q.tipe)) {
        throw new DomainException(
          'VALIDATION_FAILED',
          `Tipe pertanyaan '${q.tipe}' tidak valid`,
        );
      }
      const catalogRule = KATALOG_PERTANYAAN[q.kode];
      if (catalogRule && q.tipe !== catalogRule.tipe) {
        throw new DomainException(
          'VALIDATION_FAILED',
          `Tipe pertanyaan '${q.tipe}' tidak cocok dengan katalog '${catalogRule.tipe}' untuk kode '${q.kode}'`,
        );
      }
      if (allowedCodes && q.kode !== 'CATATAN' && !allowedCodes.has(q.kode)) {
        continue;
      }
      if (HTML_TAG_REGEX.test(q.teks) || HTML_TAG_REGEX.test(q.alasan)) {
        throw new DomainException(
          'VALIDATION_FAILED',
          'Pertanyaan tidak boleh mengandung HTML atau tag markup',
        );
      }
      if (q.teks.length > 140 || q.alasan.length > 200) {
        throw new DomainException(
          'VALIDATION_FAILED',
          'Teks pertanyaan (maks 140) atau alasan (maks 200) melebihi batas',
        );
      }

      const lower = `${q.teks} ${q.alasan}`.toLowerCase();
      if (PII_KEYWORDS.some((kw) => lower.includes(kw))) {
        throw new DomainException(
          'VALIDATION_FAILED',
          'Pertanyaan dilarang meminta data pribadi pelanggan atau kredensial',
        );
      }

      if (q.tipe === 'PILIHAN_TUNGGAL' || q.tipe === 'PILIHAN_GANDA') {
        if (!q.opsi || q.opsi.length < 2 || q.opsi.length > 6) {
          throw new DomainException(
            'VALIDATION_FAILED',
            'Pertanyaan pilihan harus memiliki 2 sampai 6 opsi',
          );
        }
        for (const opt of q.opsi) {
          if (opt.label.length > 40 || HTML_TAG_REGEX.test(opt.label)) {
            throw new DomainException(
              'VALIDATION_FAILED',
              'Label opsi maksimal 40 karakter teks polos',
            );
          }
        }
      }

      validated.push(q);
    }

    return validated;
  }

  /**
   * FR-PTN-12: Create pre-production questionnaire after nota confirmation
   * for menus missing targetPorsiBerikut or confirmed bahan missing recipe qty.
   */
  async createPreProductionSessionForImpor(
    imporStokId: string,
    confirmedBahanIds: string[],
    tx?: Prisma.TransactionClient,
  ) {
    const db = tx ?? this.prisma;
    const questions: PertanyaanItem[] = [];

    const menusNeedingTarget = await db.menu.findMany({
      where: {
        aktif: true,
        targetPorsiBerikut: null,
        resepItems: {
          some: { bahanId: { in: confirmedBahanIds } },
        },
      },
      take: 3,
      orderBy: { nama: 'asc' },
    });

    for (const m of menusNeedingTarget) {
      questions.push({
        id: `q-target-${randomUUID().slice(0, 8)}`,
        kode: 'TARGET_PORSI',
        tipe: 'ANGKA',
        teks: `Rencana buat berapa porsi untuk ${m.nama} hari ini?`,
        alasan: 'Menentukan target porsi produksi awal dari stok nota yang baru masuk.',
        wajib: false,
        peran: 'PEMILIK',
        resepId: m.id,
        angka: { min: 1, maks: 500, langkah: 1, satuan: 'porsi' },
        bawaan: m.jumlahPorsiResep,
      });
    }

    if (questions.length < 5 && confirmedBahanIds.length > 0) {
      const existingResepBahan = await db.resepItem.findMany({
        where: { bahanId: { in: confirmedBahanIds } },
        select: { bahanId: true },
      });
      const usedSet = new Set(existingResepBahan.map((r) => r.bahanId));
      const unusedBahanIds = confirmedBahanIds.filter((id) => !usedSet.has(id));

      if (unusedBahanIds.length > 0) {
        const defaultMenu =
          menusNeedingTarget[0] ??
          (await db.menu.findFirst({ where: { aktif: true }, orderBy: { nama: 'asc' } }));

        if (defaultMenu) {
          const bahanRows = await db.bahan.findMany({
            where: { id: { in: unusedBahanIds.slice(0, 5 - questions.length) } },
          });
          for (const b of bahanRows) {
            if (questions.length >= 5) break;
            questions.push({
              id: `q-takaran-${randomUUID().slice(0, 8)}`,
              kode: 'TAKARAN_BAHAN',
              tipe: 'ANGKA',
              teks: `Takaran ${b.nama} per ${defaultMenu.jumlahPorsiResep} porsi ${defaultMenu.nama}?`,
              alasan: 'Bahan baru dari nota belum memiliki takaran di resep.',
              wajib: false,
              peran: 'PEMILIK',
              resepId: defaultMenu.id,
              bahanId: b.id,
              angka: { min: 0.1, maks: 50000, langkah: 1, satuan: b.satuanDasar },
            });
          }
        }
      }
    }

    if (questions.length === 0) {
      return null;
    }

    const validated = this.validateQuestions(questions);
    const kedaluwarsaPada = new Date(Date.now() + 24 * 60 * 60 * 1000);

    return db.sesiPertanyaan.create({
      data: {
        imporStokId,
        ronde: 1,
        maksRonde: 1,
        status: StatusSesiPertanyaan.DIAJUKAN,
        pertanyaanJson: validated as unknown as Prisma.InputJsonValue,
        drafJson: {} as Prisma.InputJsonValue,
        kedaluwarsaPada,
      },
    });
  }

  async getSession(
    sesiId: string,
    actorRole: PeranPengguna,
    actorWarungId?: string | null,
  ) {
    const sesi = await this.prisma.sesiPertanyaan.findUnique({
      where: { id: sesiId },
      include: { evaluasi: { select: { warungId: true } } },
    });
    if (!sesi) {
      throw new DomainException('NOT_FOUND', 'Sesi pertanyaan tidak ditemukan');
    }

    if (
      actorWarungId &&
      sesi.evaluasi?.warungId &&
      sesi.evaluasi.warungId !== actorWarungId
    ) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Akses ditolak: sesi kuesioner bukan milik warung Anda',
      );
    }

    if (
      sesi.status === StatusSesiPertanyaan.DIAJUKAN &&
      sesi.kedaluwarsaPada <= new Date()
    ) {
      await this.prisma.sesiPertanyaan.update({
        where: { id: sesi.id },
        data: { status: StatusSesiPertanyaan.KEDALUWARSA },
      });
      throw new DomainException(
        'SESI_KEDALUWARSA',
        'Sesi pertanyaan sudah kedaluwarsa',
      );
    }

    const questions = sesi.pertanyaanJson as unknown as PertanyaanItem[];
    const visibleQuestions =
      actorRole === PeranPengguna.pemilik
        ? questions
        : questions.filter((q) => q.peran === 'SEMUA');

    if (actorRole === PeranPengguna.staf && visibleQuestions.length === 0) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Sesi pertanyaan ini hanya dapat diakses oleh Pemilik',
      );
    }

    return {
      ...sesi,
      maksRonde: sesi.maksRonde ?? 2,
      versi: sesi.versi ?? 1,
      pertanyaan: visibleQuestions,
      draf: (sesi.drafJson as Record<string, unknown>) ?? {},
      waktuServer: new Date().toISOString(),
    };
  }

  async saveDraft(
    sesiId: string,
    dto: JawabSesiDto,
    actorRole: PeranPengguna,
    actorWarungId?: string | null,
  ) {
    const sesi = await this.getSession(sesiId, actorRole, actorWarungId);
    if (sesi.status !== StatusSesiPertanyaan.DIAJUKAN) {
      throw new DomainException(
        'STATE_CONFLICT',
        `Sesi berada pada status ${sesi.status}`,
      );
    }
    if (dto.versi !== undefined && sesi.versi !== dto.versi) {
      throw new DomainException(
        'VERSION_CONFLICT',
        'Versi sesi pertanyaan tidak cocok; silakan muat ulang',
      );
    }

    const qMap = new Map(sesi.pertanyaan.map((q) => [q.id, q]));
    const normalized = normalizeJawabanItems(dto.jawaban);
    const draf = { ...(sesi.drafJson as Record<string, unknown>) };

    for (const ans of normalized) {
      const q = qMap.get(ans.pertanyaanId);
      if (!q) {
        throw new DomainException(
          'JAWABAN_TIDAK_VALID',
          `Pertanyaan '${ans.pertanyaanId}' tidak ditemukan atau tidak sesuai peran`,
        );
      }
      if (ans.status === 'DIJAWAB') {
        const sanitizedNilai = this.validateAnswerValue(q, ans.nilai);
        draf[ans.pertanyaanId] = { status: 'DIJAWAB', nilai: sanitizedNilai };
      } else {
        draf[ans.pertanyaanId] = { status: ans.status };
      }
    }

    const updated = await this.prisma.sesiPertanyaan.update({
      where: { id: sesiId },
      data: {
        drafJson: draf as Prisma.InputJsonValue,
        versi: { increment: 1 },
      },
    });

    return {
      ...updated,
      maksRonde: updated.maksRonde ?? 2,
      versi: updated.versi ?? 1,
      pertanyaan: sesi.pertanyaan,
      draf: (updated.drafJson as Record<string, unknown>) ?? {},
      waktuServer: new Date().toISOString(),
    };
  }

  async submitPreProductionAnswers(
    sesiId: string,
    dto: JawabSesiDto,
    actor: { id: string; role: PeranPengguna; warungId?: string | null },
  ) {
    const sesi = await this.prisma.sesiPertanyaan.findUnique({
      where: { id: sesiId },
    });
    if (!sesi) {
      throw new DomainException('NOT_FOUND', 'Sesi pertanyaan tidak ditemukan');
    }
    if (
      sesi.status === StatusSesiPertanyaan.KEDALUWARSA ||
      sesi.kedaluwarsaPada <= new Date()
    ) {
      throw new DomainException(
        'SESI_KEDALUWARSA',
        'Sesi pertanyaan sudah kedaluwarsa',
      );
    }
    if (sesi.status !== StatusSesiPertanyaan.DIAJUKAN) {
      throw new DomainException('STATE_CONFLICT', `Sesi sudah ${sesi.status}`);
    }
    if (dto.versi !== undefined && sesi.versi !== undefined && sesi.versi !== dto.versi) {
      throw new DomainException(
        'VERSION_CONFLICT',
        'Versi sesi pertanyaan tidak cocok; silakan muat ulang',
      );
    }

    const questions = sesi.pertanyaanJson as unknown as PertanyaanItem[];
    const qMap = new Map(questions.map((q) => [q.id, q]));
    const normalized = normalizeJawabanItems(dto.jawaban);

    const diffs: Array<{
      kode: KodePertanyaanType;
      menuId?: string;
      bahanId?: string;
      nilaiLama: number | null;
      nilaiBaru: number;
    }> = [];

    for (const ans of normalized) {
      const q = qMap.get(ans.pertanyaanId);
      if (!q) {
        throw new DomainException(
          'JAWABAN_TIDAK_VALID',
          `Pertanyaan '${ans.pertanyaanId}' tidak ditemukan di sesi ini`,
        );
      }
      if (q.peran === 'PEMILIK' && actor.role !== PeranPengguna.pemilik) {
        throw new DomainException(
          'FORBIDDEN_ROLE',
          'Hanya Pemilik yang dapat menjawab pertanyaan ini',
        );
      }

      if (ans.status !== 'DIJAWAB') {
        if (q.wajib && ans.status === 'LEWATI') {
          throw new DomainException(
            'JAWABAN_TIDAK_VALID',
            `Pertanyaan '${q.teks}' wajib diisi`,
          );
        }
        continue;
      }

      this.validateAnswerValue(q, ans.nilai);
    }

    return this.prisma.$transaction(async (tx) => {
      for (const ans of normalized) {
        const q = qMap.get(ans.pertanyaanId)!;
        const nilai =
          ans.status === 'DIJAWAB' ? this.validateAnswerValue(q, ans.nilai) : null;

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
              nilai === null ? Prisma.JsonNull : (nilai as Prisma.InputJsonValue),
            dijawabOleh: actor.id,
          },
          update: {
            status: ans.status,
            nilaiJson:
              nilai === null ? Prisma.JsonNull : (nilai as Prisma.InputJsonValue),
            dijawabOleh: actor.id,
          },
        });

        if (ans.status !== 'DIJAWAB' || nilai === null) continue;

        if (q.kode === 'TARGET_PORSI' && q.resepId && typeof nilai === 'number') {
          const menu = await tx.menu.findUnique({ where: { id: q.resepId } });
          if (menu) {
            const nextPorsi = Math.round(nilai);
            diffs.push({
              kode: 'TARGET_PORSI',
              menuId: menu.id,
              nilaiLama: menu.targetPorsiBerikut,
              nilaiBaru: nextPorsi,
            });
            await tx.menu.update({
              where: { id: menu.id },
              data: { targetPorsiBerikut: nextPorsi, version: { increment: 1 } },
            });
          }
        } else if (
          q.kode === 'TAKARAN_BAHAN' &&
          q.resepId &&
          q.bahanId &&
          typeof nilai === 'number'
        ) {
          const bahan = await tx.bahan.findUnique({ where: { id: q.bahanId } });
          const existing = await tx.resepItem.findUnique({
            where: { menuId_bahanId: { menuId: q.resepId, bahanId: q.bahanId } },
          });
          if (bahan) {
            diffs.push({
              kode: 'TAKARAN_BAHAN',
              menuId: q.resepId,
              bahanId: q.bahanId,
              nilaiLama: existing ? Number(existing.qty) : null,
              nilaiBaru: nilai,
            });
            await tx.resepItem.upsert({
              where: { menuId_bahanId: { menuId: q.resepId, bahanId: q.bahanId } },
              create: {
                menuId: q.resepId,
                bahanId: q.bahanId,
                qty: nilai,
                satuanDasar: bahan.satuanDasar as SatuanDasar,
                susutPct: 0,
              },
              update: { qty: nilai },
            });
          }
        }
      }

      const updatedSesi = await tx.sesiPertanyaan.update({
        where: { id: sesi.id },
        data: {
          status: StatusSesiPertanyaan.DIJAWAB,
          versi: { increment: 1 },
        },
      });

      if (this.auditService) {
        await this.auditService.append(
          {
            warungId: actor.warungId ?? null,
            actorType: 'user',
            actorId: actor.id,
            aksi: 'kuesioner.praproduksi_disimpan',
            entitas: 'sesi_pertanyaan',
            entitasId: sesi.id,
            detail: { diffs },
          },
          tx,
        );
      }

      return { sesi: updatedSesi, diffs };
    });
  }

  validateAnswerValue(
    q: PertanyaanItem,
    nilai: NilaiJawabanTerisi,
  ): NilaiJawabanTerisi {
    if (q.tipe === 'ANGKA') {
      if (typeof nilai !== 'number' || !Number.isFinite(nilai)) {
        throw new DomainException(
          'JAWABAN_TIDAK_VALID',
          `Jawaban '${q.teks}' harus berupa angka`,
        );
      }
      if (q.angka && (nilai < q.angka.min || nilai > q.angka.maks)) {
        throw new DomainException(
          'JAWABAN_TIDAK_VALID',
          `Jawaban '${q.teks}' harus antara ${q.angka.min} dan ${q.angka.maks}`,
        );
      }
      return nilai;
    }

    if (q.tipe === 'SKALA') {
      if (typeof nilai !== 'number' || !Number.isFinite(nilai)) {
        throw new DomainException(
          'JAWABAN_TIDAK_VALID',
          `Jawaban '${q.teks}' harus berupa angka skala`,
        );
      }
      const min = q.skala?.min ?? q.angka?.min ?? 1;
      const maks = q.skala?.maks ?? q.angka?.maks ?? 5;
      if (nilai < min || nilai > maks) {
        throw new DomainException(
          'JAWABAN_TIDAK_VALID',
          `Jawaban '${q.teks}' harus antara ${min} dan ${maks}`,
        );
      }
      return Math.round(nilai);
    }

    if (q.tipe === 'YA_TIDAK') {
      if (typeof nilai !== 'boolean') {
        throw new DomainException(
          'JAWABAN_TIDAK_VALID',
          `Jawaban '${q.teks}' harus berupa boolean`,
        );
      }
      return nilai;
    }

    if (q.tipe === 'WAKTU') {
      if (typeof nilai !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(nilai)) {
        throw new DomainException(
          'JAWABAN_TIDAK_VALID',
          `Jawaban '${q.teks}' harus berformat HH:mm`,
        );
      }
      if (q.waktu && (nilai < q.waktu.min || nilai > q.waktu.maks)) {
        throw new DomainException(
          'JAWABAN_TIDAK_VALID',
          `Jam '${nilai}' di luar jam operasional (${q.waktu.min} - ${q.waktu.maks})`,
        );
      }
      return nilai;
    }

    if (q.tipe === 'PILIHAN_TUNGGAL') {
      if (typeof nilai !== 'string') {
        throw new DomainException(
          'JAWABAN_TIDAK_VALID',
          `Jawaban '${q.teks}' harus berupa satu pilihan`,
        );
      }
      if (q.opsi && !q.opsi.some((o) => o.nilai === nilai)) {
        throw new DomainException(
          'JAWABAN_TIDAK_VALID',
          `Pilihan '${nilai}' tidak terdaftar pada pertanyaan ini`,
        );
      }
      return nilai;
    }

    if (q.tipe === 'PILIHAN_GANDA') {
      if (!Array.isArray(nilai)) {
        throw new DomainException(
          'JAWABAN_TIDAK_VALID',
          `Jawaban '${q.teks}' harus berupa daftar pilihan`,
        );
      }
      if (q.opsi) {
        const valid = new Set(q.opsi.map((o) => o.nilai));
        if (nilai.some((v) => !valid.has(v))) {
          throw new DomainException(
            'JAWABAN_TIDAK_VALID',
            `Terdapat pilihan di luar opsi yang tersedia`,
          );
        }
      }
      return nilai;
    }

    if (q.tipe === 'TEKS_PENDEK') {
      if (typeof nilai !== 'string') {
        throw new DomainException(
          'JAWABAN_TIDAK_VALID',
          `Jawaban '${q.teks}' harus berupa teks singkat`,
        );
      }
      const maxLen = q.teksPendek?.maxLength ?? 140;
      const clean = stripControlChars(nilai).slice(0, maxLen);
      return clean;
    }

    return nilai;
  }
}
