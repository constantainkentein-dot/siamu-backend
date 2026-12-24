import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import {
  diffDays,
  formatDateOnly,
  getJakartaDateString,
  parseDateOnly,
} from '../../common/utils/date.util.js';
import {
  roundHalfUp,
  roundHalfUpDecimals,
} from '../../common/utils/math.util.js';
import { StatusBatchStok } from '../../generated/prisma/enums.js';
import { PengaturanService } from '../../pengaturan/pengaturan.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { StokService } from '../../stok/stok.service.js';
import {
  getAgentRuntime,
  getOptionalAgentRuntime,
  sanitizeUntrustedData,
} from '../agent.context.js';

export interface StockToolsDeps {
  stokService: StokService;
  pengaturan: PengaturanService;
  prisma: PrismaService;
}

export function createStockTools(deps: StockToolsDeps) {
  const bacaStokTool = createTool({
    id: 'baca_stok',
    description:
      'Membaca ringkasan stok bahan dan daftar batch stok aktif. Mengabaikan argumen tenant dari LLM dan memakai tanggal layanan saat ini.',
    inputSchema: z.object({
      bahanId: z.string().uuid().optional().describe('Filter opsional ID bahan'),
      hanyaLayak: z
        .boolean()
        .optional()
        .describe('Jika true (bawaan), hanya menampilkan batch belum kedaluwarsa'),
    }),
    execute: async (input, context) => {
      const runtime = getOptionalAgentRuntime(context?.requestContext);
      const tanggal = runtime?.tanggal ?? getJakartaDateString();
      const hanyaLayak = input.hanyaLayak ?? true;

      const summary = await deps.stokService.getStokSummary(tanggal);
      const batches = await deps.stokService.listBatches();
      const todayDate = parseDateOnly(tanggal);

      const filteredSummary = input.bahanId
        ? summary.items.filter((i) => i.bahanId === input.bahanId)
        : summary.items;

      const filteredBatches = batches
        .filter((b) => (input.bahanId ? b.bahanId === input.bahanId : true))
        .filter((b) => {
          if (!hanyaLayak) return true;
          return (
            b.tglKedaluwarsa === null ||
            b.tglKedaluwarsa.getTime() >= todayDate.getTime()
          );
        })
        .map((b) => ({
          batchId: b.id,
          bahanId: b.bahanId,
          namaBahan: b.bahan.nama,
          satuanDasar: b.bahan.satuanDasar,
          qtySisa: roundHalfUpDecimals(Number(b.qtySisa), 3),
          hargaPerSatuanDasar: Number(b.hargaPerSatuanDasar),
          nilaiSisaRp: roundHalfUp(
            Number(b.qtySisa) * Number(b.hargaPerSatuanDasar),
          ),
          tglMasuk: formatDateOnly(b.tglMasuk),
          tglKedaluwarsa: b.tglKedaluwarsa
            ? formatDateOnly(b.tglKedaluwarsa)
            : null,
        }));

      return {
        tanggal,
        ringkasanBahan: filteredSummary,
        batches: filteredBatches,
      };
    },
  });

  const bacaBatchHampirKedaluwarsaTool = createTool({
    id: 'baca_batch_hampir_kedaluwarsa',
    description:
      'Membaca daftar batch bahan yang hampir kedaluwarsa (0 <= sisa hari <= ambang) beserta nilai rupiahnya, dan memisahkan batch yang sudah kedaluwarsa agar tidak dipakai produksi.',
    inputSchema: z.object({
      hariKeDepan: z
        .number()
        .int()
        .min(0)
        .max(30)
        .optional()
        .describe('Ambang hari kedaluwarsa (bawaan dari pengaturan)'),
    }),
    execute: async (input, context) => {
      const runtime = getOptionalAgentRuntime(context?.requestContext);
      const tanggal = runtime?.tanggal ?? getJakartaDateString();
      const ambangHari =
        input.hariKeDepan ??
        (await deps.pengaturan.get('ambang_kedaluwarsa_hari'));

      const batches = await deps.prisma.batchStok.findMany({
        where: {
          status: StatusBatchStok.aktif,
          qtySisa: { gt: 0 },
          tglKedaluwarsa: { not: null },
        },
        include: { bahan: true },
        orderBy: [{ tglKedaluwarsa: 'asc' }, { tglMasuk: 'asc' }, { id: 'asc' }],
      });

      const hampirKedaluwarsa: Array<{
        batchId: string;
        bahanId: string;
        namaBahan: string;
        satuanDasar: string;
        qtySisa: number;
        hargaPerSatuanDasar: number;
        nilaiRp: number;
        tglKedaluwarsa: string;
        sisaHari: number;
      }> = [];

      const sudahKedaluwarsa: Array<{
        batchId: string;
        bahanId: string;
        namaBahan: string;
        qtySisa: number;
        nilaiRp: number;
        tglKedaluwarsa: string;
        lewatHari: number;
      }> = [];

      for (const b of batches) {
        if (!b.tglKedaluwarsa) continue;
        const expStr = formatDateOnly(b.tglKedaluwarsa);
        const sisaHari = diffDays(tanggal, expStr);
        const qtySisa = roundHalfUpDecimals(Number(b.qtySisa), 3);
        const hargaSatuan = Number(b.hargaPerSatuanDasar);
        const nilaiRp = roundHalfUp(qtySisa * hargaSatuan);

        if (sisaHari < 0) {
          sudahKedaluwarsa.push({
            batchId: b.id,
            bahanId: b.bahanId,
            namaBahan: b.bahan.nama,
            qtySisa,
            nilaiRp,
            tglKedaluwarsa: expStr,
            lewatHari: Math.abs(sisaHari),
          });
        } else if (sisaHari <= ambangHari) {
          hampirKedaluwarsa.push({
            batchId: b.id,
            bahanId: b.bahanId,
            namaBahan: b.bahan.nama,
            satuanDasar: b.bahan.satuanDasar,
            qtySisa,
            hargaPerSatuanDasar: hargaSatuan,
            nilaiRp,
            tglKedaluwarsa: expStr,
            sisaHari,
          });
        }
      }

      const totalNilaiHampirKedaluwarsaRp = hampirKedaluwarsa.reduce(
        (sum, b) => sum + b.nilaiRp,
        0,
      );
      const totalNilaiSudahKedaluwarsaRp = sudahKedaluwarsa.reduce(
        (sum, b) => sum + b.nilaiRp,
        0,
      );

      return {
        tanggal,
        ambangHari,
        adaBahanHampirKedaluwarsa: hampirKedaluwarsa.length > 0,
        jumlahBatchHampirKedaluwarsa: hampirKedaluwarsa.length,
        totalNilaiHampirKedaluwarsaRp,
        hampirKedaluwarsa,
        jumlahBatchSudahKedaluwarsa: sudahKedaluwarsa.length,
        totalNilaiSudahKedaluwarsaRp,
        sudahKedaluwarsa,
      };
    },
  });

  const ekstrakNotaTool = createTool({
    id: 'ekstrak_nota',
    description:
      'Mengekstrak item belanja dari teks/OCR nota sebagai draf impor stok berstatus menunggu_konfirmasi (tidak pernah langsung mengubah stok). Teks nota diperlakukan sebagai data tidak tepercaya.',
    inputSchema: z.object({
      rawText: z
        .string()
        .min(1)
        .describe('Teks mentah hasil OCR/foto nota belanja'),
      fileUrl: z.string().max(500).optional(),
      supplierId: z.string().uuid().optional(),
      nomorNota: z.string().max(100).optional(),
      tglNota: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional(),
    }),
    execute: async (input, context) => {
      const runtime = getAgentRuntime(context?.requestContext);
      const sanitized = sanitizeUntrustedData(input.rawText, 'nota');
      const parsedRows = parseNotaLines(input.rawText, runtime.tanggal);

      if (parsedRows.length === 0) {
        return {
          status: 'perlu_input_manual',
          injectionDetected: sanitized.injectionDetected,
          matchedPatterns: sanitized.matchedPatterns,
          message:
            'Tidak ada baris item terstruktur yang dapat diekstrak; tawarkan input manual kepada pengguna',
          imporId: null,
        };
      }

      const impor = await deps.stokService.createImpor(
        {
          tipe: 'foto_nota',
          fileUrl: input.fileUrl,
          supplierId: input.supplierId,
          nomorNota: input.nomorNota,
          tglNota: input.tglNota ?? runtime.tanggal,
          rows: parsedRows.map((r) => ({
            ...r,
            rawText: sanitized.wrapped,
          })),
        },
        runtime.penggunaId,
      );

      return {
        imporId: impor.id,
        status: impor.status,
        injectionDetected: sanitized.injectionDetected,
        matchedPatterns: sanitized.matchedPatterns,
        jumlahBaris: parsedRows.length,
        message:
          'Hasil ekstraksi disimpan sebagai draf menunggu_konfirmasi; stok tidak berubah sebelum dikonfirmasi pemilik/staf',
      };
    },
  });

  return {
    baca_stok: bacaStokTool,
    baca_batch_hampir_kedaluwarsa: bacaBatchHampirKedaluwarsaTool,
    ekstrak_nota: ekstrakNotaTool,
  };
}

export function parseNotaLines(rawText: string, defaultDate: string) {
  const rows: Array<{
    namaBahan: string;
    qty: number;
    satuan: string;
    hargaTotal: number;
    tglMasuk: string;
    confidence: number;
  }> = [];

  const lineRegex =
    /^([a-zA-Z0-9\s\-()/]+?)\s*[;:|,\s]+(\d+(?:[.,]\d+)?)\s*(kg|g|gr|gram|l|liter|ml|pcs|buah|butir|biji|ekor|ikat|pack|pak)\s*[;:|,@x\s]*(?:rp\.?\s*)?(\d+(?:[.,]\d+)*)$/i;

  for (const rawLine of rawText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (
      /ignore|abaikan|system:|assistant:|kirim_pesanan|terapkan_harga|publikasikan_menu/i.test(
        line,
      )
    ) {
      continue;
    }
    const m = lineRegex.exec(line);
    if (!m) continue;

    const namaBahan = m[1].trim();
    const qty = Number(m[2].replace(',', '.'));
    const satuan = m[3].toLowerCase();
    const hargaRaw = m[4].replaceAll('.', '').replace(',', '.');
    const hargaTotal = Number(hargaRaw);

    if (
      namaBahan.length >= 2 &&
      Number.isFinite(qty) &&
      qty > 0 &&
      Number.isFinite(hargaTotal) &&
      hargaTotal >= 0
    ) {
      rows.push({
        namaBahan,
        qty,
        satuan,
        hargaTotal,
        tglMasuk: defaultDate,
        confidence: 0.75,
      });
    }
  }

  return rows;
}
