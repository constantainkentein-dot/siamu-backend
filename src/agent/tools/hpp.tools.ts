import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { roundHalfUp, roundHalfUpDecimals } from '../../common/utils/math.util.js';
import { HppService } from '../../hpp/hpp.service.js';
import { PengaturanService } from '../../pengaturan/pengaturan.service.js';

export interface HppToolsDeps {
  hppService: HppService;
  pengaturan: PengaturanService;
}

export function createHppTools(deps: HppToolsDeps) {
  const hitungHppTool = createTool({
    id: 'hitung_hpp',
    description:
      'Menghitung HPP per porsi secara deterministik untuk daftar menu dari harga batch layak pakai atau harga supplier berlaku. Wajib dipakai alih-alih menghitung sendiri.',
    inputSchema: z.object({
      menuIds: z.array(z.string().uuid()).min(1).describe('Daftar ID menu'),
      metode: z
        .enum(['FEFO_BATCH', 'WEIGHTED_AVG', 'LAST_PURCHASE'])
        .optional()
        .describe('Metode biaya bahan (bawaan dari pengaturan warung)'),
    }),
    execute: async (input) => {
      const results = await deps.hppService.hitung({
        menuIds: input.menuIds,
        metode: input.metode,
        allowIncomplete: true,
        persistSnapshot: true,
      });

      return {
        hasil: results.map((r) => ({
          calcId: r.calcId,
          menuId: r.menuId,
          namaMenu: r.namaMenu,
          metode: r.metode,
          hpp: r.hpp,
          hargaJual: r.hargaJual,
          marginRp: r.marginRp,
          marginPct: r.marginPct,
          targetMarginPct: r.targetMarginPct,
          diBawahTarget: r.diBawahTarget,
          suggestedPrice: r.suggestedPrice,
          statusKelengkapan: r.incomplete ? 'TIDAK_LENGKAP' : 'LENGKAP',
          missingBahan: r.missingBahan,
          breakdown: r.breakdown,
        })),
      };
    },
  });

  const hitungMarginTool = createTool({
    id: 'hitung_margin',
    description:
      'Menghitung margin nominal dan persen untuk satu menu (opsional dengan simulasi harga jual tertentu).',
    inputSchema: z.object({
      menuId: z.string().uuid(),
      hargaJual: z
        .number()
        .positive()
        .optional()
        .describe('Opsional: simulasi harga jual baru'),
    }),
    execute: async (input) => {
      const [r] = await deps.hppService.hitung({
        menuIds: [input.menuId],
        allowIncomplete: true,
        persistSnapshot: false,
      });

      const hargaDipakai = input.hargaJual ?? r.hargaJual;
      const marginRp = hargaDipakai - r.hpp;
      const marginPct =
        hargaDipakai > 0
          ? roundHalfUpDecimals(((hargaDipakai - r.hpp) / hargaDipakai) * 100, 1)
          : 0;

      return {
        menuId: r.menuId,
        namaMenu: r.namaMenu,
        hpp: r.hpp,
        hargaJual: hargaDipakai,
        marginRp,
        marginPct,
        targetMarginPct: r.targetMarginPct,
        diBawahTarget: marginPct < r.targetMarginPct,
        statusKelengkapan: r.incomplete ? 'TIDAK_LENGKAP' : 'LENGKAP',
      };
    },
  });

  const hitungHargaUsulanTool = createTool({
    id: 'hitung_harga_usulan',
    description:
      'Menghitung harga jual usulan sesuai target margin warung (BR-07) dan memeriksa apakah kenaikan melebihi ambang perhatian (15% / batas warung).',
    inputSchema: z.object({
      menuId: z.string().uuid(),
    }),
    execute: async (input) => {
      const [r] = await deps.hppService.hitung({
        menuIds: [input.menuId],
        allowIncomplete: true,
        persistSnapshot: false,
      });
      const batasPct = await deps.pengaturan.get('batas_ubah_harga_pct');

      if (r.incomplete || r.suggestedPrice === null) {
        return {
          menuId: r.menuId,
          namaMenu: r.namaMenu,
          dapatDiusulkan: false,
          alasan: 'Data harga bahan belum lengkap untuk menghitung harga usulan',
        };
      }

      const hargaLama = r.hargaJual;
      const hargaUsulan = r.suggestedPrice;
      const perubahanRp = hargaUsulan - hargaLama;
      const perubahanPct =
        hargaLama > 0
          ? roundHalfUpDecimals(((hargaUsulan - hargaLama) / hargaLama) * 100, 1)
          : 0;
      const marginBaruPct =
        hargaUsulan > 0
          ? roundHalfUpDecimals(((hargaUsulan - r.hpp) / hargaUsulan) * 100, 1)
          : 0;
      const marginBaruRp = roundHalfUp(hargaUsulan - r.hpp);

      return {
        menuId: r.menuId,
        namaMenu: r.namaMenu,
        dapatDiusulkan: true,
        hpp: r.hpp,
        hargaLama,
        hargaUsulan,
        perubahanRp,
        perubahanPct,
        marginLamaPct: r.marginPct,
        marginBaruRp,
        marginBaruPct,
        targetMarginPct: r.targetMarginPct,
        perluPerhatian: Math.abs(perubahanPct) > 15,
        melebihiBatasMaksimal: Math.abs(perubahanPct) > batasPct,
        batasUbahHargaPct: batasPct,
      };
    },
  });

  return {
    hitung_hpp: hitungHppTool,
    hitung_margin: hitungMarginTool,
    hitung_harga_usulan: hitungHargaUsulanTool,
  };
}
