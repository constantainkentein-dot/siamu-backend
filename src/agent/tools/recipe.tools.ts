import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { PrismaService } from '../../prisma/prisma.service.js';

export interface RecipeToolsDeps {
  prisma: PrismaService;
}

export function createRecipeTools(deps: RecipeToolsDeps) {
  const bacaResepTool = createTool({
    id: 'baca_resep',
    description:
      'Membaca daftar menu dan komposisi resep beserta satuan dasar dan porsi hasil per resep.',
    inputSchema: z.object({
      menuId: z.string().uuid().optional().describe('ID menu spesifik (opsional)'),
      hanyaAktif: z
        .boolean()
        .optional()
        .describe('Jika true (bawaan), hanya membaca menu aktif'),
    }),
    execute: async (input) => {
      const hanyaAktif = input.hanyaAktif ?? true;
      const menus = await deps.prisma.menu.findMany({
        where: {
          ...(input.menuId ? { id: input.menuId } : {}),
          ...(hanyaAktif ? { aktif: true } : {}),
        },
        include: {
          resepItems: {
            include: { bahan: true },
            orderBy: { bahanId: 'asc' },
          },
        },
        orderBy: { nama: 'asc' },
      });

      return {
        jumlahMenu: menus.length,
        menus: menus.map((m) => ({
          menuId: m.id,
          nama: m.nama,
          kategori: m.kategori,
          aktif: m.aktif,
          jumlahPorsiResep: m.jumlahPorsiResep,
          hargaJual: Number(m.hargaJual),
          targetMarginPct: Number(m.targetMarginPct),
          resepItems: m.resepItems.map((ri) => ({
            bahanId: ri.bahanId,
            namaBahan: ri.bahan.nama,
            qtyResep: Number(ri.qty),
            satuanDasar: ri.satuanDasar,
            susutPct: Number(ri.susutPct),
          })),
        })),
      };
    },
  });

  return {
    baca_resep: bacaResepTool,
  };
}
