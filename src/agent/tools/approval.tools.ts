import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { HargaService } from '../../harga/harga.service.js';
import { KontenService } from '../../konten/konten.service.js';
import { PesananService } from '../../pesanan/pesanan.service.js';
import { getAgentRuntime } from '../agent.context.js';

export interface ApprovalToolsDeps {
  pesananService: PesananService;
  hargaService: HargaService;
  kontenService: KontenService;
}

/**
 * R2 tools: NEVER execute external/business mutations directly.
 * They strictly submit requests to the HITL Approval Center in 'menunggu' status (FR-APR-01).
 */
export function createApprovalTools(deps: ApprovalToolsDeps) {
  const kirimPesananSupplierTool = createTool({
    id: 'kirim_pesanan_supplier',
    description:
      'Mengajukan draf pesanan supplier ke Approval Center (R2, status MENUNGGU). Pesanan tidak akan dikirim sebelum disetujui Pemilik.',
    inputSchema: z.object({
      pesananId: z.string().uuid(),
      overrideMinOrder: z.boolean().optional(),
    }),
    execute: async (input, context) => {
      const runtime = getAgentRuntime(context?.requestContext);
      const result = await deps.pesananService.ajukanApproval(
        input.pesananId,
        {
          overrideMinOrder: input.overrideMinOrder ?? true,
        },
        runtime.warungId,
      );

      if (!runtime.createdApprovalIds.includes(result.approval.id)) {
        runtime.createdApprovalIds.push(result.approval.id);
      }

      return {
        approvalId: result.approval.id,
        jenis: result.approval.jenis,
        status: result.approval.status,
        targetTipe: result.approval.targetTipe,
        targetId: result.approval.targetId,
        berlakuSampai: result.approval.berlakuSampai.toISOString(),
        pesananStatus: result.pesanan.status,
        message:
          'Permintaan approval pengiriman pesanan dibuat (MENUNGGU keputusan Pemilik)',
      };
    },
  });

  const terapkanHargaJualTool = createTool({
    id: 'terapkan_harga_jual',
    description:
      'Mengajukan usulan perubahan harga jual menu ke Approval Center (R2, status MENUNGGU). Harga jual resep tidak berubah sebelum disetujui Pemilik.',
    inputSchema: z.object({
      menuId: z.string().uuid(),
      hargaBaru: z.number().positive(),
      alasan: z.string().max(500).optional(),
    }),
    execute: async (input, context) => {
      const runtime = getAgentRuntime(context?.requestContext);
      const req = await deps.hargaService.createRequest(
        {
          menuId: input.menuId,
          hargaBaru: input.hargaBaru,
          alasan:
            input.alasan ??
            'Usulan penyesuaian harga untuk memenuhi target margin',
          overrideBatas: runtime.peran === 'pemilik',
        },
        runtime.peran,
        runtime.warungId,
      );

      if (!runtime.createdHargaRequestIds.includes(req.id)) {
        runtime.createdHargaRequestIds.push(req.id);
      }

      const result = await deps.hargaService.ajukanApproval(
        req.id,
        runtime.warungId,
      );
      if (!runtime.createdApprovalIds.includes(result.approval.id)) {
        runtime.createdApprovalIds.push(result.approval.id);
      }

      return {
        approvalId: result.approval.id,
        permintaanId: req.id,
        jenis: result.approval.jenis,
        status: result.approval.status,
        hargaLama: Number(req.hargaLama),
        hargaBaru: Number(req.hargaBaru),
        marginBaruPct: Number(req.marginBaruPct),
        berlakuSampai: result.approval.berlakuSampai.toISOString(),
        message:
          'Permintaan approval perubahan harga dibuat (MENUNGGU keputusan Pemilik)',
      };
    },
  });

  const publikasikanMenuTool = createTool({
    id: 'publikasikan_menu',
    description:
      'Mengajukan publikasi draf teks menu WhatsApp/Story ke Approval Center (R2, status MENUNGGU). Tidak mengirim pesan otomatis.',
    inputSchema: z.object({
      teksId: z.string().uuid(),
    }),
    execute: async (input, context) => {
      const runtime = getAgentRuntime(context?.requestContext);
      const result = await deps.kontenService.ajukanApproval(
        input.teksId,
        runtime.warungId,
      );

      if (!runtime.createdApprovalIds.includes(result.approval.id)) {
        runtime.createdApprovalIds.push(result.approval.id);
      }

      return {
        approvalId: result.approval.id,
        teksId: result.konten.id,
        jenis: result.approval.jenis,
        status: result.approval.status,
        kanal: result.konten.kanal,
        berlakuSampai: result.approval.berlakuSampai.toISOString(),
        message:
          'Permintaan approval publikasi teks menu dibuat (MENUNGGU keputusan Pemilik)',
      };
    },
  });

  return {
    kirim_pesanan_supplier: kirimPesananSupplierTool,
    terapkan_harga_jual: terapkanHargaJualTool,
    publikasikan_menu: publikasikanMenuTool,
  };
}
