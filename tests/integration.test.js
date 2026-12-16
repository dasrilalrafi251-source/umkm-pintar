import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DataStore } from '../src/db/store.js';
import { processSale, restockIngredient } from '../src/services/posService.js';
import { generateIncomeStatement, recordExpense } from '../src/services/financeService.js';
import { generateStockForecast } from '../src/services/aiForecastService.js';
import { answerFinancialQuery } from '../src/services/aiChatbotService.js';

describe('Pengujian Integrasi (Integration Testing) - UMKM Pintar', () => {
  it('IT-01: Alur POS -> Pengurangan Stok Resep (BOM) -> Pembaruan Laporan Laba-Rugi', () => {
    const store = new DataStore();
    const kopiBefore = store.state.ingredients.find((i) => i.id === 'ing-kopi').stock;
    const susuBefore = store.state.ingredients.find((i) => i.id === 'ing-susu').stock;
    const finBefore = generateIncomeStatement(store, { days: 30 });

    const tx = processSale(store, {
      items: [{ menuId: 'menu-kopsu', qty: 2 }],
      paymentMethod: 'QRIS',
      cashier: 'Siti Rahma (Kasir)',
    });

    const kopiAfter = store.state.ingredients.find((i) => i.id === 'ing-kopi').stock;
    const susuAfter = store.state.ingredients.find((i) => i.id === 'ing-susu').stock;
    const finAfter = generateIncomeStatement(store, { days: 30 });

    // Resep Kopi Susu = 18g kopi, 140ml susu per cup -> x2 = 36g & 280ml
    assert.equal(kopiBefore - kopiAfter, 36);
    assert.equal(susuBefore - susuAfter, 280);
    assert.equal(finAfter.totalRevenue - finBefore.totalRevenue, tx.totalAmount);
    assert.equal(finAfter.grossProfit - finBefore.grossProfit, tx.grossProfit);
  });

  it('IT-02: Validasi atomik — transaksi gagal jika stok kurang dan tidak memotong bahan lain', () => {
    const store = new DataStore();
    const gulaBefore = store.state.ingredients.find((i) => i.id === 'ing-gula-aren').stock;
    const txCountBefore = store.state.transactions.length;

    assert.throws(
      () =>
        processSale(store, {
          items: [{ menuId: 'menu-kopsu', qty: 500 }], // butuh 9000g kopi (melebihi stok)
          paymentMethod: 'QRIS',
        }),
      /tidak mencukupi/i
    );

    const gulaAfter = store.state.ingredients.find((i) => i.id === 'ing-gula-aren').stock;
    assert.equal(gulaAfter, gulaBefore, 'Bahan lain tidak boleh berkurang saat transaksi gagal');
    assert.equal(store.state.transactions.length, txCountBefore);
  });

  it('IT-03: Alur Restock Bahan Baku -> Arus Kas Pembelian -> Pembaruan Rekomendasi AI Forecast', () => {
    const store = new DataStore();
    const kopiForecastBefore = generateStockForecast(store).forecasts.find(
      (f) => f.ingredientId === 'ing-kopi'
    );

    const restockRes = restockIngredient(store, {
      ingredientId: 'ing-kopi',
      addedQty: 3000,
      newDaysToExpiry: 60,
      recordAsExpense: true,
    });

    const finAfter = generateIncomeStatement(store, { days: 30 });
    const kopiForecastAfter = generateStockForecast(store).forecasts.find(
      (f) => f.ingredientId === 'ing-kopi'
    );

    assert.equal(restockRes.totalCost, 3000 * 220);
    assert.ok(finAfter.totalInventoryPurchase >= restockRes.totalCost);
    assert.ok(
      kopiForecastAfter.daysOfStockRemaining > kopiForecastBefore.daysOfStockRemaining,
      'Sisa hari stok harus meningkat setelah restock'
    );
    assert.equal(kopiForecastAfter.status, 'AMAN');
  });

  it('IT-04: Alur Pengeluaran Operasional -> Laba Bersih -> Sinkronisasi Real-Time Chatbot AI', async () => {
    const store = new DataStore();
    const finBefore = generateIncomeStatement(store, { days: 30 });

    recordExpense(store, {
      category: 'Listrik & Air',
      description: 'Tambahan token listrik dapur',
      amount: 250000,
    });

    const finAfter = generateIncomeStatement(store, { days: 30 });
    assert.equal(finBefore.netProfit - finAfter.netProfit, 250000);

    const chatRes = await answerFinancialQuery(store, {
      message: 'Berapa laba bersih usaha saya sekarang?',
    });
    assert.equal(chatRes.intent, 'laba_rugi');
    assert.ok(
      chatRes.reply.includes(Math.abs(finAfter.netProfit).toLocaleString('id-ID')),
      'Jawaban Chatbot AI harus mencerminkan angka laba bersih terbaru secara real-time'
    );
  });
});
