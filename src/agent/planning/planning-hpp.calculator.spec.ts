import { describe, expect, it } from 'vitest';
import { calculatePlanningHpp } from './planning-hpp.calculator.js';

describe('calculatePlanningHpp', () => {
  it('computes accurate HPP & margin from complete DB/owner ingredient costs', () => {
    const res = calculatePlanningHpp({
      namaMenu: 'Ayam Geprek',
      menuId: 'menu-1',
      targetPorsi: 30,
      targetMarginPct: 35,
      bahan: [
        {
          bahanId: 'b-ayam',
          namaBahan: 'Ayam Fillet',
          qtyPerPorsi: 150,
          satuan: 'gram',
          hargaPerSatuanRp: 50,
          stokTersedia: 5000,
          dariStokDb: true,
        },
        {
          bahanId: 'b-beras',
          namaBahan: 'Beras',
          qtyPerPorsi: 150,
          satuan: 'gram',
          hargaPerSatuanRp: 14,
          stokTersedia: 2000,
          dariStokDb: true,
        },
      ],
    });

    expect(res.sumberHpp).toBe('BAHAN_DB_DAN_PEMILIK');
    expect(res.hppPerPorsiRp).toBe(9600);
    expect(res.totalModalProduksiRp).toBe(288000);
    expect(res.marginDapatDihitung).toBe(true);
    // ceil(9600 / 0.65 = 14769.23 -> 15000)
    expect(res.saranHargaJualRp).toBe(15000);
    expect(res.marginPerPorsiRp).toBe(5400);
    expect(res.marginPersen).toBe(36);
    expect(res.statusStokBahan[0]?.statusStok).toBe('CUKUP');
    expect(res.statusStokBahan[1]?.statusStok).toBe('KURANG_STOK');
  });

  it('uses owner modal estimate per portion cleanly when detailed ingredient prices are absent', () => {
    const res = calculatePlanningHpp({
      namaMenu: 'Ayam Geprek Sambal Matah',
      targetPorsi: 30,
      modalPerPorsiPemilikRp: 10500,
      targetMarginPct: 35,
      bahan: [
        { namaBahan: 'Ayam Fillet', dariStokDb: true, stokTersedia: 4000 },
        { namaBahan: 'Cabai Rawit', dariStokDb: false },
      ],
    });

    expect(res.sumberHpp).toBe('MODAL_PERKIRAAN_PEMILIK');
    expect(res.hppPerPorsiRp).toBe(10500);
    expect(res.totalModalProduksiRp).toBe(315000);
    expect(res.marginDapatDihitung).toBe(true);
    // ceil(10500 / 0.65 = 16153.85 -> 16500)
    expect(res.saranHargaJualRp).toBe(16500);
    expect(res.marginPerPorsiRp).toBe(6000);
    expect(res.marginPersen).toBe(36.4);
    expect(res.estimasiOmzetTotalRp).toBe(495000);
    expect(res.estimasiLabaKotorTotalRp).toBe(180000);
  });

  it('emits variance warning (>15%) when complete ingredient cost and owner modal differ significantly', () => {
    const res = calculatePlanningHpp({
      namaMenu: 'Nasi Goreng Warung',
      targetPorsi: 20,
      modalPerPorsiPemilikRp: 15000,
      targetMarginPct: 30,
      bahan: [
        {
          namaBahan: 'Beras',
          biayaPerPorsiRp: 3000,
          dariStokDb: true,
          stokTersedia: 5000,
        },
        {
          namaBahan: 'Telur & Bumbu',
          biayaPerPorsiRp: 5000,
          dariStokDb: true,
          stokTersedia: 30,
        },
      ],
    });

    expect(res.sumberHpp).toBe('BAHAN_DB_DAN_PEMILIK');
    expect(res.hppPerPorsiRp).toBe(8000);
    expect(res.selisihModalVsBahanRp).toBe(7000);
    expect(res.selisihModalVsBahanPct).toBe(87.5);
    expect(res.peringatan.some((w) => w.includes('berbeda'))).toBe(true);
  });

  it('strictly refuses fake margin when neither ingredient prices nor owner modal estimate is supplied', () => {
    const res = calculatePlanningHpp({
      namaMenu: 'Soto Betawi Spesial',
      targetPorsi: 25,
      modalPerPorsiPemilikRp: null,
      targetMarginPct: 35,
      hargaJualTargetRp: 20000,
      bahan: [
        { namaBahan: 'Daging Sapi', dariStokDb: false },
        { namaBahan: 'Santan', dariStokDb: false },
      ],
    });

    expect(res.sumberHpp).toBe('DATA_TIDAK_LENGKAP');
    expect(res.hppPerPorsiRp).toBeNull();
    expect(res.totalModalProduksiRp).toBeNull();
    expect(res.marginDapatDihitung).toBe(false);
    expect(res.saranHargaJualRp).toBeNull();
    expect(res.marginPerPorsiRp).toBeNull();
    expect(res.marginPersen).toBeNull();
    expect(res.estimasiOmzetTotalRp).toBeNull();
    expect(res.estimasiLabaKotorTotalRp).toBeNull();
    expect(res.peringatan[0]).toContain('tidak dapat dihitung');
  });

  it('warns on rugi/impas when selling price is at or below HPP', () => {
    const res = calculatePlanningHpp({
      namaMenu: 'Teh Manis',
      targetPorsi: 50,
      modalPerPorsiPemilikRp: 4000,
      targetMarginPct: 35,
      hargaJualTargetRp: 3500,
      bahan: [],
    });

    expect(res.marginDapatDihitung).toBe(true);
    expect(res.marginPerPorsiRp).toBe(-500);
    expect(res.diBawahTargetMargin).toBe(true);
    expect(res.peringatan.some((w) => w.includes('rugi/impas'))).toBe(true);
  });
});
