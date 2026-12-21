import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { PesananService } from '../../pesanan/pesanan.service.js';
import { RestockService } from '../../restock/restock.service.js';
import { getAgentRuntime } from '../agent.context.js';

export interface SupplierToolsDeps {
  restockService: RestockService;
  pesananService: PesananService;
}

export function createSupplierTools(deps: SupplierToolsDeps) {
  const hitungKebutuhanBelanjaTool = createTool({
    id: 'hitung_kebutuhan_belanja',
    description:
      'Menghitung kebutuhan belanja bahan secara deterministik (kebutuhan rencana + stok minimum - stok layak pakai) untuk suatu menu harian beserta opsi supplier.',
    inputSchema: z.object({
      menuHarianId: z.string().uuid(),
      tglDibutuhkan: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    }),
    execute: async (input) => {
      return deps.restockService.hitung({
        menuHarianId: input.menuHarianId,
        tglDibutuhkan: input.tglDibutuhkan,
      });
    },
  });

  const bandingkanHargaSupplierTool = createTool({
    id: 'bandingkan_harga_supplier',
    description:
      'Membandingkan harga antarsupplier (per kemasan, min order, biaya kirim, lead time, harga kedaluwarsa/stale) untuk usulan restock menu harian.',
    inputSchema: z.object({
      menuHarianId: z.string().uuid(),
    }),
    execute: async (input) => {
      try {
        const usulans = await deps.restockService.getOpsi(input.menuHarianId);
        return {
          menuHarianId: input.menuHarianId,
          usulans: usulans.map((u) => ({
            usulanId: u.id,
            bahanId: u.bahanId,
            namaBahan: u.bahan.nama,
            qtyKurang: Number(u.qtyKurang),
            opsi: u.opsi.map((o) => ({
              supplierId: o.supplierId,
              namaSupplier: o.supplier.nama,
              qtyOrderPack: Number(o.qtyOrder),
              hargaSatuan: Number(o.hargaSatuan),
              total: Number(o.total),
              peringkat: o.peringkat,
              dipilih: o.dipilih,
              leadTimeHari: o.supplier.leadTimeHari,
              minimumOrder: Number(o.supplier.minimumOrder),
              biayaKirim: Number(o.supplier.biayaKirim),
            })),
          })),
        };
      } catch {
        return deps.restockService.hitung({ menuHarianId: input.menuHarianId });
      }
    },
  });

  const buatDraftPesananTool = createTool({
    id: 'buat_draft_pesanan',
    description:
      'Membuat draf pesanan pembelian ke supplier (status draft, R1). Wajib gunakan persis qty = packs, satuan = satuanKemasan, dan hargaSatuan = hargaKemasan dari keluaran hitung_kebutuhan_belanja/bandingkan_harga_supplier (jangan menghitung ulang harga satuan sendiri). Tidak mengirim pesanan ke supplier sebelum disetujui pemilik.',
    inputSchema: z.object({
      supplierId: z.string().uuid(),
      usulanRestockId: z.string().uuid().optional(),
      items: z
        .array(
          z.object({
            bahanId: z.string().uuid(),
            qty: z.number().positive(),
            satuan: z.string().min(1).max(60),
            hargaSatuan: z.number().min(0),
          }),
        )
        .min(1),
    }),
    execute: async (input, context) => {
      const runtime = getAgentRuntime(context?.requestContext);
      const pesanan = await deps.pesananService.createDraft(
        {
          supplierId: input.supplierId,
          usulanRestockId: input.usulanRestockId,
          items: input.items,
        },
        true,
      );

      if (!runtime.createdPesananIds.includes(pesanan.id)) {
        runtime.createdPesananIds.push(pesanan.id);
      }

      return {
        pesananId: pesanan.id,
        supplierId: pesanan.supplierId,
        namaSupplier: pesanan.supplier.nama,
        status: pesanan.status,
        biayaKirim: Number(pesanan.biayaKirim),
        total: Number(pesanan.total),
        minimumOrder: Number(pesanan.supplier.minimumOrder),
        memenuhiMinimumOrder:
          Number(pesanan.total) >= Number(pesanan.supplier.minimumOrder),
        teksPesanan: pesanan.teksPesanan,
        items: pesanan.items.map((i) => ({
          bahanId: i.bahanId,
          namaBahan: i.bahan.nama,
          qty: Number(i.qty),
          satuan: i.satuan,
          hargaSatuan: Number(i.hargaSatuan),
          subtotal: Number(i.subtotal),
        })),
      };
    },
  });

  return {
    hitung_kebutuhan_belanja: hitungKebutuhanBelanjaTool,
    bandingkan_harga_supplier: bandingkanHargaSupplierTool,
    buat_draft_pesanan: buatDraftPesananTool,
  };
}
