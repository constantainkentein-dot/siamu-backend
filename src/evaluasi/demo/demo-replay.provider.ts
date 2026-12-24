import { Injectable } from '@nestjs/common';
import type { RingkasanRun } from '../../contracts/kontrak.js';
import type { Pertanyaan } from '../../contracts/kontrak-evaluasi.js';
import {
  buildDeterministicFallbackQuestions,
  type CatalogHydrationContext,
  type EvaluationGap,
} from '../../kuesioner/katalog-pertanyaan.js';

@Injectable()
export class DemoReplayProvider {
  isDemoMode(explicitModeDemo?: boolean): boolean {
    return Boolean(explicitModeDemo || process.env.DEMO_MODE === 'true');
  }

  replayQuestionnaire(
    gaps: EvaluationGap[],
    ctx: CatalogHydrationContext & { tanggal: string; ronde: number },
  ): Pertanyaan[] {
    const roundGaps = gaps.filter((g) => g.rondeDisarankan === ctx.ronde);
    const selectedGaps = roundGaps.length > 0 ? roundGaps : gaps;
    return buildDeterministicFallbackQuestions(selectedGaps, {
      ...ctx,
      maxQuestions: 5,
    });
  }

  replaySummary(params: {
    tanggal: string;
    totalMenu: number;
    saranKuantitasCount: number;
    saranHargaCount: number;
    dataKurangCount: number;
    simulasi: boolean;
  }): RingkasanRun {
    const prefix = params.simulasi ? '[Simulasi Demo] ' : '';
    if (params.dataKurangCount === params.totalMenu && params.totalMenu > 0) {
      return {
        teks: `${prefix}Evaluasi ${params.tanggal} selesai: data hari sejenis masih kurang dari 3 hari sehingga belum ada saran penyesuaian otomatis.`,
        angka: [
          { label: 'Menu dievaluasi', nilai: params.totalMenu, satuan: 'PORSI' },
        ],
      };
    }

    return {
      teks: `${prefix}Evaluasi ${params.tanggal} selesai untuk ${params.totalMenu} menu: dihasilkan ${params.saranKuantitasCount} saran penyesuaian porsi dan ${params.saranHargaCount} usulan harga (menunggu Approval Center).`,
      angka: [
        { label: 'Menu dievaluasi', nilai: params.totalMenu, satuan: 'PORSI' },
        { label: 'Saran porsi', nilai: params.saranKuantitasCount, satuan: 'PORSI' },
        { label: 'Usulan harga', nilai: params.saranHargaCount, satuan: 'PORSI' },
      ],
    };
  }
}
