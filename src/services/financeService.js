import { sanitizeText } from './authService.js';

export function formatRupiah(amount) {
  const rounded = Math.round(Number(amount) || 0);
  const prefix = rounded < 0 ? '-Rp ' : 'Rp ';
  return prefix + Math.abs(rounded).toLocaleString('id-ID');
}

export function generateIncomeStatement(store, { days = 30 } = {}) {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - days);

  const transactions = store.state.transactions.filter(
    (t) => new Date(t.timestamp) >= cutoff
  );
  const allExpenses = store.state.expenses.filter(
    (e) => new Date(e.timestamp) >= cutoff
  );

  const totalRevenue = transactions.reduce((s, t) => s + t.totalAmount, 0);
  const totalHpp = transactions.reduce((s, t) => s + t.totalHpp, 0);
  const grossProfit = totalRevenue - totalHpp;

  // Pisahkan biaya operasional vs pembelian stok bahan baku agar tidak double-counting dengan HPP
  const operatingExpenses = allExpenses.filter((e) => e.category !== 'Pembelian Bahan Baku');
  const inventoryPurchases = allExpenses.filter((e) => e.category === 'Pembelian Bahan Baku');

  const totalOperatingExpense = operatingExpenses.reduce((s, e) => s + e.amount, 0);
  const totalInventoryPurchase = inventoryPurchases.reduce((s, e) => s + e.amount, 0);
  const netProfit = grossProfit - totalOperatingExpense;
  const netCashFlow = totalRevenue - totalOperatingExpense - totalInventoryPurchase;

  const grossMarginPct = totalRevenue > 0 ? Number(((grossProfit / totalRevenue) * 100).toFixed(1)) : 0;
  const netMarginPct = totalRevenue > 0 ? Number(((netProfit / totalRevenue) * 100).toFixed(1)) : 0;

  // Breakdown biaya operasional per kategori
  const expenseByCategoryMap = new Map();
  for (const exp of operatingExpenses) {
    expenseByCategoryMap.set(
      exp.category,
      (expenseByCategoryMap.get(exp.category) || 0) + exp.amount
    );
  }
  const expenseBreakdown = Array.from(expenseByCategoryMap.entries())
    .map(([category, amount]) => ({ category, amount }))
    .sort((a, b) => b.amount - a.amount);

  // Breakdown pembayaran (Tunai, QRIS, Transfer)
  const paymentMap = new Map();
  for (const tx of transactions) {
    const prev = paymentMap.get(tx.paymentMethod) || { count: 0, amount: 0 };
    prev.count += 1;
    prev.amount += tx.totalAmount;
    paymentMap.set(tx.paymentMethod, prev);
  }
  const paymentBreakdown = Array.from(paymentMap.entries()).map(([method, data]) => ({
    method,
    ...data,
  }));

  // Performa menu (penjualan & profit)
  const menuStatsMap = new Map();
  for (const tx of transactions) {
    for (const item of tx.items) {
      const prev = menuStatsMap.get(item.menuId) || {
        menuId: item.menuId,
        name: item.name,
        qtySold: 0,
        revenue: 0,
        hpp: 0,
        profit: 0,
      };
      prev.qtySold += item.qty;
      prev.revenue += item.subtotal;
      prev.hpp += item.totalHpp;
      prev.profit += item.subtotal - item.totalHpp;
      menuStatsMap.set(item.menuId, prev);
    }
  }
  const topMenus = Array.from(menuStatsMap.values()).sort((a, b) => b.revenue - a.revenue);

  // Tren harian (untuk grafik dashboard)
  const dailyMap = new Map();
  for (const tx of transactions) {
    const dateKey = tx.timestamp.slice(0, 10);
    const prev = dailyMap.get(dateKey) || { date: dateKey, revenue: 0, grossProfit: 0, orders: 0 };
    prev.revenue += tx.totalAmount;
    prev.grossProfit += tx.grossProfit;
    prev.orders += 1;
    dailyMap.set(dateKey, prev);
  }
  const dailyTrend = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  // Hitung Bankability / Skor Kelayakan Pinjaman Modal UMKM (0 - 100)
  let bankabilityScore = 0;
  const bankabilityFactors = [];

  if (transactions.length >= 20) {
    bankabilityScore += 30;
    bankabilityFactors.push('Pencatatan transaksi digital konsisten (>= 20 transaksi)');
  } else if (transactions.length > 0) {
    bankabilityScore += 15;
    bankabilityFactors.push('Riwayat transaksi digital masih awal (< 20 transaksi)');
  }

  if (netMarginPct >= 20) {
    bankabilityScore += 30;
    bankabilityFactors.push(`Margin laba bersih sangat sehat (${netMarginPct}%)`);
  } else if (netMarginPct >= 10) {
    bankabilityScore += 20;
    bankabilityFactors.push(`Margin laba bersih cukup baik (${netMarginPct}%)`);
  } else if (netProfit > 0) {
    bankabilityScore += 10;
    bankabilityFactors.push(`Usaha profit tipis (${netMarginPct}%)`);
  } else {
    bankabilityFactors.push('Usaha masih mengalami rugi bersih pada periode ini');
  }

  if (operatingExpenses.length >= 3) {
    bankabilityScore += 20;
    bankabilityFactors.push('Pembukuan biaya operasional tercatat rapi & transparan');
  } else {
    bankabilityScore += 10;
    bankabilityFactors.push('Pencatatan biaya operasional perlu dilengkapi');
  }

  const nonCashRatio =
    totalRevenue > 0
      ? ((paymentMap.get('QRIS')?.amount || 0) + (paymentMap.get('Transfer')?.amount || 0)) / totalRevenue
      : 0;
  if (nonCashRatio >= 0.4) {
    bankabilityScore += 20;
    bankabilityFactors.push(`Rekam jejak pembayaran non-tunai kuat (${Math.round(nonCashRatio * 100)}%)`);
  } else {
    bankabilityScore += 10;
    bankabilityFactors.push('Porsi pembayaran QRIS/Transfer dapat ditingkatkan untuk verifikasi bank');
  }

  const bankabilityStatus =
    bankabilityScore >= 80
      ? 'SANGAT LAYAK (Siap Ajukan KUR / Fintech)'
      : bankabilityScore >= 60
      ? 'LAYAK BERSYARAT'
      : 'PERLU PERBAIKAN PEMBUKUAN';

  const recommendedLoanLimit = Math.max(0, Math.round(Math.max(netProfit, 0) * 6));

  return {
    periodDays: days,
    generatedAt: new Date().toISOString(),
    businessName: store.state.businessProfile.name,
    transactionCount: transactions.length,
    totalRevenue,
    totalHpp,
    grossProfit,
    grossMarginPct,
    totalOperatingExpense,
    totalInventoryPurchase,
    netProfit,
    netMarginPct,
    netCashFlow,
    avgOrderValue: transactions.length > 0 ? Math.round(totalRevenue / transactions.length) : 0,
    expenseBreakdown,
    paymentBreakdown,
    topMenus,
    dailyTrend,
    bankability: {
      score: bankabilityScore,
      status: bankabilityStatus,
      recommendedLoanLimit,
      factors: bankabilityFactors,
    },
  };
}

export function recordExpense(store, { category, description, amount, actor = 'owner', role = 'owner' }) {
  const cleanCategory = sanitizeText(category, 60);
  const cleanDesc = sanitizeText(description, 150);
  const numAmount = Number(amount);

  if (!cleanCategory) throw new Error('Kategori pengeluaran wajib diisi.');
  if (!cleanDesc) throw new Error('Deskripsi pengeluaran wajib diisi.');
  if (Number.isNaN(numAmount) || numAmount <= 0) {
    throw new Error('Nominal pengeluaran harus berupa angka lebih dari 0.');
  }

  const entry = {
    id: `EXP-${101 + store.state.expenses.length}`,
    timestamp: new Date().toISOString(),
    category: cleanCategory,
    description: cleanDesc,
    amount: Math.round(numAmount),
    recordedBy: actor,
  };

  store.state.expenses.push(entry);
  store.addAuditLog({
    actor,
    role,
    action: 'EXPENSE_RECORDED',
    detail: `Catat pengeluaran ${cleanCategory}: ${cleanDesc} (${formatRupiah(numAmount)})`,
    status: 'SUCCESS',
  });
  store.save();

  return entry;
}

export function exportIncomeStatementCsv(statement) {
  const lines = [
    ['Laporan Laba-Rugi UMKM Pintar', statement.businessName],
    ['Periode', `${statement.periodDays} Hari Terakhir`],
    ['Tanggal Cetak', statement.generatedAt.slice(0, 10)],
    [],
    ['Komponen Keuangan', 'Nominal (IDR)'],
    ['Total Pendapatan / Omzet', statement.totalRevenue],
    ['Harga Pokok Penjualan (HPP)', statement.totalHpp],
    ['Laba Kotor (Gross Profit)', statement.grossProfit],
    ['Total Biaya Operasional', statement.totalOperatingExpense],
    ['Laba Bersih (Net Profit)', statement.netProfit],
    ['Margin Laba Bersih (%)', `${statement.netMarginPct}%`],
    ['Arus Kas Bersih', statement.netCashFlow],
    ['Skor Kelayakan Kredit UMKM', `${statement.bankability.score}/100 (${statement.bankability.status})`],
    [],
    ['Rincian Biaya Operasional', 'Nominal (IDR)'],
    ...statement.expenseBreakdown.map((e) => [e.category, e.amount]),
    [],
    ['Performa Menu', 'Terjual (Porsi)', 'Omzet (IDR)', 'Laba Kotor (IDR)'],
    ...statement.topMenus.map((m) => [m.name, m.qtySold, m.revenue, m.profit]),
  ];

  return lines
    .map((row) => row.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
    .join('\n');
}
