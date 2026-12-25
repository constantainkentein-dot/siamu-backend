import {
  ceilToStep,
  roundHalfUp,
  roundHalfUpDecimals,
} from '../../common/utils/math.util.js';

export interface PlanningBahanCostInput {
  bahanId?: string;
  namaBahan: string;
  qtyPerPorsi?: number;
  satuan?: string;
  hargaPerSatuanRp?: number | null;
  biayaPerPorsiRp?: number | null;
  stokTersedia?: number | null;
  dariStokDb?: boolean;
}

export interface PlanningHppInput {
  namaMenu: string;
  menuId?: string | null;
  targetPorsi: number;
  modalPerPorsiPemilikRp?: number | null;
  bahan: PlanningBahanCostInput[];
  targetMarginPct: number;
  hargaJualTargetRp?: number | null;
  pembulatanRp?: number;
}

export interface PlanningBahanStatus {
  bahanId?: string;
  namaBahan: string;
  biayaPerPorsiRp: number | null;
  totalKebutuhan: number | null;
  satuan?: string;
  stokTersedia: number | null;
  statusStok:
    | 'CUKUP'
    | 'KURANG_STOK'
    | 'BELUM_ADA_DI_DB'
    | 'BELUM_ADA_TAKARAN';
  sumberBiaya: 'DB_STOK' | 'INPUT_PEMILIK' | 'BELUM_ADA';
}

export interface PlanningHppResult {
  namaMenu: string;
  menuId: string | null;
  targetPorsi: number;
  sumberHpp:
    | 'BAHAN_DB_DAN_PEMILIK'
    | 'MODAL_PERKIRAAN_PEMILIK'
    | 'DATA_TIDAK_LENGKAP';
  hppBahanTerhitungPerPorsiRp: number | null;
  modalPerkiraanPemilikPerPorsiRp: number | null;
  hppPerPorsiRp: number | null;
  selisihModalVsBahanRp: number | null;
  selisihModalVsBahanPct: number | null;
  totalModalProduksiRp: number | null;
  targetMarginPct: number;
  marginDapatDihitung: boolean;
  saranHargaJualRp: number | null;
  hargaJualDipakaiRp: number | null;
  marginPerPorsiRp: number | null;
  marginPersen: number | null;
  estimasiOmzetTotalRp: number | null;
  estimasiLabaKotorTotalRp: number | null;
  diBawahTargetMargin: boolean;
  statusStokBahan: PlanningBahanStatus[];
  bahanTanpaHarga: string[];
  peringatan: string[];
}

function resolveBahanStockStatus(
  item: PlanningBahanCostInput,
  totalKebutuhan: number | null,
): PlanningBahanStatus['statusStok'] {
  if (!item.dariStokDb && item.stokTersedia == null) {
    return 'BELUM_ADA_DI_DB';
  }
  if (totalKebutuhan === null || item.stokTersedia == null) {
    return 'BELUM_ADA_TAKARAN';
  }
  return item.stokTersedia >= totalKebutuhan ? 'CUKUP' : 'KURANG_STOK';
}

/**
 * Pure deterministic HPP & margin engine for interactive warung planning.
 * Never fabricates HPP or margin when both ingredient cost and owner estimate are missing.
 */
export function calculatePlanningHpp(
  input: PlanningHppInput,
): PlanningHppResult {
  const targetPorsi = Math.max(1, Math.round(input.targetPorsi));
  const targetMarginPct = Math.min(99, Math.max(0, input.targetMarginPct));
  const pembulatan = input.pembulatanRp ?? 500;
  const peringatan: string[] = [];
  const bahanTanpaHarga: string[] = [];
  const statusStokBahan: PlanningBahanStatus[] = [];

  let sumIngredientCost = 0;
  let hasAnyIngredientCost = false;

  for (const b of input.bahan) {
    const qtyPerPorsi =
      b.qtyPerPorsi !== undefined && b.qtyPerPorsi > 0 ? b.qtyPerPorsi : null;
    const totalKebutuhan =
      qtyPerPorsi !== null ? roundHalfUpDecimals(qtyPerPorsi * targetPorsi, 3) : null;

    let resolvedCost: number | null = null;
    let sumberBiaya: PlanningBahanStatus['sumberBiaya'] = 'BELUM_ADA';

    if (b.biayaPerPorsiRp != null && b.biayaPerPorsiRp > 0) {
      resolvedCost = roundHalfUpDecimals(b.biayaPerPorsiRp, 2);
      sumberBiaya = b.dariStokDb ? 'DB_STOK' : 'INPUT_PEMILIK';
    } else if (
      qtyPerPorsi !== null &&
      b.hargaPerSatuanRp != null &&
      b.hargaPerSatuanRp > 0
    ) {
      resolvedCost = roundHalfUpDecimals(qtyPerPorsi * b.hargaPerSatuanRp, 2);
      sumberBiaya = b.dariStokDb ? 'DB_STOK' : 'INPUT_PEMILIK';
    }

    if (resolvedCost !== null && resolvedCost > 0) {
      sumIngredientCost += resolvedCost;
      hasAnyIngredientCost = true;
    } else {
      bahanTanpaHarga.push(b.namaBahan);
    }

    statusStokBahan.push({
      ...(b.bahanId ? { bahanId: b.bahanId } : {}),
      namaBahan: b.namaBahan,
      biayaPerPorsiRp: resolvedCost,
      totalKebutuhan,
      ...(b.satuan ? { satuan: b.satuan } : {}),
      stokTersedia: b.stokTersedia ?? null,
      statusStok: resolveBahanStockStatus(b, totalKebutuhan),
      sumberBiaya,
    });
  }

  const hppBahanTerhitungPerPorsiRp =
    hasAnyIngredientCost && sumIngredientCost > 0
      ? roundHalfUp(sumIngredientCost)
      : null;

  const modalPemilik =
    input.modalPerPorsiPemilikRp != null && input.modalPerPorsiPemilikRp > 0
      ? roundHalfUp(input.modalPerPorsiPemilikRp)
      : null;

  let sumberHpp: PlanningHppResult['sumberHpp'];
  let hppPerPorsiRp: number | null = null;
  let selisihModalVsBahanRp: number | null = null;
  let selisihModalVsBahanPct: number | null = null;

  if (
    hppBahanTerhitungPerPorsiRp !== null &&
    hppBahanTerhitungPerPorsiRp > 0 &&
    bahanTanpaHarga.length === 0
  ) {
    sumberHpp = 'BAHAN_DB_DAN_PEMILIK';
    hppPerPorsiRp = hppBahanTerhitungPerPorsiRp;

    if (modalPemilik !== null) {
      selisihModalVsBahanRp = roundHalfUp(modalPemilik - hppPerPorsiRp);
      selisihModalVsBahanPct = roundHalfUpDecimals(
        (selisihModalVsBahanRp / hppPerPorsiRp) * 100,
        1,
      );
      if (Math.abs(selisihModalVsBahanPct) > 15) {
        peringatan.push(
          `Perkiraan modal pemilik (Rp${modalPemilik.toLocaleString('id-ID')}) berbeda ${Math.abs(selisihModalVsBahanPct)}% dari total biaya bahan terhitung (Rp${hppPerPorsiRp.toLocaleString('id-ID')}). Menggunakan rincian biaya bahan terhitung; pastikan tidak ada bumbu/gas yang terlewat.`,
        );
      }
    }
  } else if (modalPemilik !== null) {
    sumberHpp = 'MODAL_PERKIRAAN_PEMILIK';
    hppPerPorsiRp = modalPemilik;

    if (hppBahanTerhitungPerPorsiRp !== null) {
      selisihModalVsBahanRp = roundHalfUp(
        modalPemilik - hppBahanTerhitungPerPorsiRp,
      );
      selisihModalVsBahanPct =
        hppBahanTerhitungPerPorsiRp > 0
          ? roundHalfUpDecimals(
              (selisihModalVsBahanRp / hppBahanTerhitungPerPorsiRp) * 100,
              1,
            )
          : null;
      if (hppBahanTerhitungPerPorsiRp > modalPemilik) {
        peringatan.push(
          `Biaya bahan yang sudah tercatat di stok saja mencapai Rp${hppBahanTerhitungPerPorsiRp.toLocaleString('id-ID')}/porsi, sudah melebihi perkiraan modal pemilik Rp${modalPemilik.toLocaleString('id-ID')}/porsi.`,
        );
      }
    }

    if (bahanTanpaHarga.length > 0) {
      peringatan.push(
        `Beberapa bahan belum memiliki harga/takaran rinci (${bahanTanpaHarga.join(', ')}); HPP memakai modal perkiraan pemilik Rp${modalPemilik.toLocaleString('id-ID')}/porsi.`,
      );
    }
  } else if (
    hppBahanTerhitungPerPorsiRp !== null &&
    hppBahanTerhitungPerPorsiRp > 0
  ) {
    sumberHpp = 'BAHAN_DB_DAN_PEMILIK';
    hppPerPorsiRp = hppBahanTerhitungPerPorsiRp;
    if (bahanTanpaHarga.length > 0) {
      peringatan.push(
        `Harga bahan berikut belum lengkap sehingga tidak masuk hitungan HPP: ${bahanTanpaHarga.join(', ')}. Lengkapi harga beli agar HPP makin akurat.`,
      );
    }
  } else {
    sumberHpp = 'DATA_TIDAK_LENGKAP';
    peringatan.push(
      'HPP dan margin tidak dapat dihitung karena modal perkiraan per 1 porsi dan harga bahan belum tersedia. Isi modal perkiraan 1 porsi atau harga beli bahan terlebih dahulu agar perhitungan akurat.',
    );

    return {
      namaMenu: input.namaMenu,
      menuId: input.menuId ?? null,
      targetPorsi,
      sumberHpp,
      hppBahanTerhitungPerPorsiRp: null,
      modalPerkiraanPemilikPerPorsiRp: null,
      hppPerPorsiRp: null,
      selisihModalVsBahanRp: null,
      selisihModalVsBahanPct: null,
      totalModalProduksiRp: null,
      targetMarginPct,
      marginDapatDihitung: false,
      saranHargaJualRp: null,
      hargaJualDipakaiRp:
        input.hargaJualTargetRp && input.hargaJualTargetRp > 0
          ? roundHalfUp(input.hargaJualTargetRp)
          : null,
      marginPerPorsiRp: null,
      marginPersen: null,
      estimasiOmzetTotalRp: null,
      estimasiLabaKotorTotalRp: null,
      diBawahTargetMargin: false,
      statusStokBahan,
      bahanTanpaHarga,
      peringatan,
    };
  }

  const totalModalProduksiRp = roundHalfUp(hppPerPorsiRp * targetPorsi);
  const rawSuggested =
    targetMarginPct < 99
      ? hppPerPorsiRp / (1 - targetMarginPct / 100)
      : hppPerPorsiRp;
  const saranHargaJualRp = ceilToStep(rawSuggested, pembulatan);
  const hargaJualDipakaiRp =
    input.hargaJualTargetRp != null && input.hargaJualTargetRp > 0
      ? roundHalfUp(input.hargaJualTargetRp)
      : saranHargaJualRp;

  const marginPerPorsiRp = roundHalfUp(hargaJualDipakaiRp - hppPerPorsiRp);
  const marginPersen =
    hargaJualDipakaiRp > 0
      ? roundHalfUpDecimals((marginPerPorsiRp / hargaJualDipakaiRp) * 100, 1)
      : 0;
  const estimasiOmzetTotalRp = roundHalfUp(hargaJualDipakaiRp * targetPorsi);
  const estimasiLabaKotorTotalRp = roundHalfUp(marginPerPorsiRp * targetPorsi);
  const diBawahTargetMargin = marginPersen < targetMarginPct;

  if (marginPerPorsiRp <= 0) {
    peringatan.push(
      'Harga jual lebih rendah atau sama dengan HPP (rugi/impas).',
    );
  }

  return {
    namaMenu: input.namaMenu,
    menuId: input.menuId ?? null,
    targetPorsi,
    sumberHpp,
    hppBahanTerhitungPerPorsiRp,
    modalPerkiraanPemilikPerPorsiRp: modalPemilik,
    hppPerPorsiRp,
    selisihModalVsBahanRp,
    selisihModalVsBahanPct,
    totalModalProduksiRp,
    targetMarginPct,
    marginDapatDihitung: true,
    saranHargaJualRp,
    hargaJualDipakaiRp,
    marginPerPorsiRp,
    marginPersen,
    estimasiOmzetTotalRp,
    estimasiLabaKotorTotalRp,
    diBawahTargetMargin,
    statusStokBahan,
    bahanTanpaHarga,
    peringatan,
  };
}
