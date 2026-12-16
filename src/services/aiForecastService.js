/**
 * AI Prediksi Stok Bahan Baku (Weighted Moving Average + Weekend Seasonality + Spoilage/Waste Detection)
 * Menghitung proyeksi pemakaian 7 hari ke depan, safety stock, reorder point,
 * dan peringatan bahan baku yang berisiko basi sebelum habis terjual.
 */
export function generateStockForecast(store, { horizonDays = 7, lookbackDays = 14 } = {}) {
  const now = new Date();
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - lookbackDays);

  const recentTx = store.state.transactions.filter((t) => new Date(t.timestamp) >= cutoff);

  // Kumpulkan pemakaian harian per ingredientId
  // Map<ingredientId, Map<dateStr, qty>>
  const dailyUsageByIng = new Map();
  for (const ing of store.state.ingredients) {
    dailyUsageByIng.set(ing.id, new Map());
  }

  for (const tx of recentTx) {
    const dateKey = tx.timestamp.slice(0, 10);
    for (const item of tx.items) {
      const recipe = item.recipe || [];
      for (const r of recipe) {
        const ingDays = dailyUsageByIng.get(r.ingredientId);
        if (ingDays) {
          ingDays.set(dateKey, (ingDays.get(dateKey) || 0) + r.qty * item.qty);
        }
      }
    }
  }

  // Hitung berapa hari weekend (Jumat, Sabtu, Minggu) dalam horizonDays ke depan
  let upcomingWeekendDays = 0;
  let upcomingWeekdayDays = 0;
  for (let i = 1; i <= horizonDays; i++) {
    const d = new Date(now);
    d.setDate(d.getDate() + i);
    const dow = d.getDay();
    if (dow === 0 || dow === 5 || dow === 6) {
      upcomingWeekendDays++;
    } else {
      upcomingWeekdayDays++;
    }
  }

  const forecasts = store.state.ingredients.map((ing) => {
    const ingDaysMap = dailyUsageByIng.get(ing.id) || new Map();

    // Bangun deret harian untuk lookbackDays
    let weightedSum = 0;
    let weightTotal = 0;
    let weekendSum = 0;
    let weekendCount = 0;
    let weekdaySum = 0;
    let weekdayCount = 0;

    for (let dAgo = lookbackDays - 1; dAgo >= 0; dAgo--) {
      const d = new Date(now);
      d.setDate(d.getDate() - dAgo);
      const key = d.toISOString().slice(0, 10);
      const qty = ingDaysMap.get(key) || 0;

      // Bobot lebih besar untuk 5 hari terakhir (tren terbaru)
      const weight = dAgo < 5 ? 1.6 : 1.0;
      weightedSum += qty * weight;
      weightTotal += weight;

      const dow = d.getDay();
      if (dow === 0 || dow === 5 || dow === 6) {
        weekendSum += qty;
        weekendCount++;
      } else {
        weekdaySum += qty;
        weekdayCount++;
      }
    }

    const avgDailyUsage = weightTotal > 0 ? weightedSum / weightTotal : 0;
    const avgWeekend = weekendCount > 0 ? weekendSum / weekendCount : avgDailyUsage;
    const avgWeekday = weekdayCount > 0 ? weekdaySum / weekdayCount : avgDailyUsage;

    // Faktor lonjakan akhir pekan (dibatasi 1.0 - 1.5 agar stabil)
    const rawSeasonality = avgWeekday > 0 ? avgWeekend / avgWeekday : 1.15;
    const weekendMultiplier = Number(Math.min(1.5, Math.max(1.0, rawSeasonality)).toFixed(2));

    // Prediksi kebutuhan untuk horizonDays ke depan
    const baseDaily = avgDailyUsage > 0 ? avgDailyUsage : Math.max(1, ing.minStock / 7);
    const projectedHorizonUsage = Math.round(
      baseDaily * upcomingWeekdayDays + baseDaily * weekendMultiplier * upcomingWeekendDays
    );

    const daysOfStockRemaining =
      baseDaily > 0 ? Number((ing.stock / baseDaily).toFixed(1)) : 99;

    // Safety stock = 2 hari pemakaian + buffer 20%
    const safetyStock = Math.round(baseDaily * 2 * 1.2);
    const reorderPoint = Math.max(ing.minStock, Math.round(baseDaily * 3 + safetyStock * 0.5));

    // Deteksi Waste / Risiko Basi (Spoilage Risk)
    const maxUsableBeforeExpiry = Math.round(baseDaily * ing.daysToExpiry);
    const potentialWasteQty = Math.max(0, Math.round(ing.stock - maxUsableBeforeExpiry));
    const potentialWasteCost = Math.round(potentialWasteQty * ing.unitCost);
    const isWasteRisk =
      ing.daysToExpiry <= 3 &&
      potentialWasteQty > Math.max(1, ing.stock * 0.15);

    // Rekomendasi belanja agar cukup untuk horizonDays + safety stock (hindari overstock untuk bahan cepat basi)
    const maxSafeTarget = Math.round(baseDaily * Math.min(horizonDays + 2, ing.shelfLifeDays));
    const targetStock = Math.min(projectedHorizonUsage + safetyStock, maxSafeTarget);
    const recommendedOrderQty = isWasteRisk
      ? 0
      : Math.max(0, Math.round(targetStock - ing.stock));
    const estimatedOrderCost = Math.round(recommendedOrderQty * ing.unitCost);

    let status = 'AMAN';
    let recommendation = 'Stok mencukupi untuk 7 hari ke depan. Pertahankan jadwal belanja rutin.';

    if (daysOfStockRemaining <= 2 || ing.stock <= ing.minStock * 0.5) {
      status = 'KRITIS';
      recommendation = `Segera belanja ${recommendedOrderQty.toLocaleString('id-ID')} ${ing.unit} hari ini agar tidak kehabisan saat jam ramai.`;
    } else if (isWasteRisk) {
      status = 'RAWAN_BASI';
      recommendation = `Risiko basi ${potentialWasteQty.toLocaleString('id-ID')} ${ing.unit} (potensi rugi Rp ${potentialWasteCost.toLocaleString('id-ID')}) dalam ${ing.daysToExpiry} hari. Buat promo bundling menu berbahan ${ing.name}!`;
    } else if (ing.stock <= reorderPoint || daysOfStockRemaining <= 4.5) {
      status = 'MENIPIS';
      recommendation = `Jadwalkan restock ${recommendedOrderQty.toLocaleString('id-ID')} ${ing.unit} dalam 1–2 hari (faktor lonjakan akhir pekan ${weekendMultiplier}x).`;
    }

    return {
      ingredientId: ing.id,
      name: ing.name,
      category: ing.category,
      unit: ing.unit,
      currentStock: ing.stock,
      minStock: ing.minStock,
      unitCost: ing.unitCost,
      daysToExpiry: ing.daysToExpiry,
      avgDailyUsage: Number(baseDaily.toFixed(1)),
      weekendMultiplier,
      projectedHorizonUsage,
      daysOfStockRemaining,
      safetyStock,
      reorderPoint,
      recommendedOrderQty,
      estimatedOrderCost,
      potentialWasteQty,
      potentialWasteCost,
      status,
      recommendation,
    };
  });

  const priorityOrder = { KRITIS: 0, RAWAN_BASI: 1, MENIPIS: 2, AMAN: 3 };
  forecasts.sort((a, b) => priorityOrder[a.status] - priorityOrder[b.status]);

  const summary = {
    modelName: 'UMKM-Forecast v1 (Weighted Moving Average + Weekend Seasonality)',
    horizonDays,
    criticalCount: forecasts.filter((f) => f.status === 'KRITIS').length,
    lowCount: forecasts.filter((f) => f.status === 'MENIPIS').length,
    wasteRiskCount: forecasts.filter((f) => f.status === 'RAWAN_BASI').length,
    safeCount: forecasts.filter((f) => f.status === 'AMAN').length,
    totalEstimatedRestockBudget: forecasts.reduce((s, f) => s + f.estimatedOrderCost, 0),
    totalPotentialWasteLoss: forecasts
      .filter((f) => f.status === 'RAWAN_BASI')
      .reduce((s, f) => s + f.potentialWasteCost, 0),
  };

  return { summary, forecasts };
}
