import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DataStore } from '../src/db/store.js';
import { AuthService, sanitizeText } from '../src/services/authService.js';
import { calculateMenuHpp, processSale } from '../src/services/posService.js';
import { exportIncomeStatementCsv, generateIncomeStatement } from '../src/services/financeService.js';
import { generateStockForecast } from '../src/services/aiForecastService.js';
import { detectIntent } from '../src/services/aiChatbotService.js';

describe('Pengujian Unit (Unit Testing) - UMKM Pintar', () => {
  it('UT-01: AuthService memverifikasi kredensial valid dan menolak password salah', () => {
    const store = new DataStore();
    const auth = new AuthService(store);

    const okRes = auth.login('owner', 'owner123');
    assert.equal(okRes.ok, true);
    assert.equal(okRes.user.role, 'owner');
    assert.ok(okRes.token.length >= 32);

    const failRes = auth.login('owner', 'salah123');
    assert.equal(failRes.ok, false);
  });

  it('UT-02: sanitizeText menghapus karakter berbahaya XSS (< dan >)', () => {
    const cleaned = sanitizeText('  <script>alert(1)</script>Kopi Enak  ');
    assert.equal(cleaned.includes('<'), false);
    assert.equal(cleaned.includes('>'), false);
    assert.equal(cleaned, 'scriptalert(1)/scriptKopi Enak');
  });

  it('UT-03: calculateMenuHpp menghitung HPP Es Kopi Susu Gula Aren dengan presisi', () => {
    const store = new DataStore();
    const kopsu = store.state.menuItems.find((m) => m.id === 'menu-kopsu');
    const hpp = calculateMenuHpp(kopsu, store.state.ingredients);
    // 18g * 220 + 140ml * 20 + 30ml * 35 = 3960 + 2800 + 1050 = 7810
    assert.equal(hpp, 7810);
  });

  it('UT-04: processSale menolak transaksi dengan keranjang kosong atau uang tunai kurang', () => {
    const store = new DataStore();
    assert.throws(() => processSale(store, { items: [] }), /kosong/i);
    assert.throws(
      () =>
        processSale(store, {
          items: [{ menuId: 'menu-kopsu', qty: 1 }],
          paymentMethod: 'Tunai',
          cashReceived: 10000,
        }),
      /Uang tunai kurang/i
    );
  });

  it('UT-05: generateStockForecast mendeteksi bahan rawan basi (Waste Risk) dan menghitung anggaran belanja', () => {
    const store = new DataStore();
    const { summary, forecasts } = generateStockForecast(store, { horizonDays: 7 });

    assert.equal(forecasts.length, store.state.ingredients.length);
    assert.ok(summary.wasteRiskCount >= 1, 'Harus mendeteksi minimal 1 bahan rawan basi dari data seed');
    assert.ok(summary.totalEstimatedRestockBudget >= 0);

    const pisang = forecasts.find((f) => f.ingredientId === 'ing-pisang');
    assert.equal(pisang.status, 'RAWAN_BASI');
    assert.ok(pisang.potentialWasteCost > 0);
  });

  it('UT-06: detectIntent mengenali seluruh kategori pertanyaan Chatbot AI Bahasa Indonesia', () => {
    assert.equal(detectIntent('Berapa laba bersih dan omzet bulan ini?'), 'laba_rugi');
    assert.equal(detectIntent('Bahan baku apa yang harus dibeli minggu depan?'), 'stok_prediksi');
    assert.equal(detectIntent('Apakah ada bahan yang hampir basi?'), 'rawan_basi');
    assert.equal(detectIntent('Apakah usaha saya layak mengajukan pinjaman KUR?'), 'pinjaman_modal');
    assert.equal(detectIntent('Menu apa yang paling laris?'), 'menu_terlaris');
    assert.equal(detectIntent('Rincian biaya operasional terbesar apa saja?'), 'pengeluaran');
  });

  it('UT-07: exportIncomeStatementCsv menghasilkan format CSV valid yang memuat Laba Bersih', () => {
    const store = new DataStore();
    const statement = generateIncomeStatement(store, { days: 30 });
    const csv = exportIncomeStatementCsv(statement);

    assert.ok(csv.includes('Laporan Laba-Rugi UMKM Pintar'));
    assert.ok(csv.includes('Laba Bersih (Net Profit)'));
    assert.ok(csv.includes(String(statement.netProfit)));
  });
});
