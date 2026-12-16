import { formatRupiah, generateIncomeStatement } from './financeService.js';
import { generateStockForecast } from './aiForecastService.js';
import { sanitizeText } from './authService.js';

export function detectIntent(message) {
  const q = message.toLowerCase();
  if (/(basi|kadaluarsa|waste|buang|rusak|promo)/.test(q)) return 'rawan_basi';
  if (/(stok|bahan|belanja|restock|habis|prediksi|forecast)/.test(q)) return 'stok_prediksi';
  if (/(pinjam|modal|kur|kredit|bank|investor|layak)/.test(q)) return 'pinjaman_modal';
  if (/(laris|menu|terbanyak|favorit|produk|best)/.test(q)) return 'menu_terlaris';
  if (/(biaya|pengeluaran|operasional|bocor|boros|expense)/.test(q)) return 'pengeluaran';
  if (/(saran|strategi|tips|tingkat|naikkan|optimasi)/.test(q)) return 'saran_bisnis';
  if (/(laba|rugi|omzet|untung|profit|margin|pendapatan|kas|keuangan|laporan)/.test(q)) return 'laba_rugi';
  return 'ringkasan';
}

function buildLocalReply(intent, finance, forecastData) {
  const topMenu = finance.topMenus[0];
  const criticalItems = forecastData.forecasts.filter((f) => f.status === 'KRITIS' || f.status === 'MENIPIS');
  const wasteItems = forecastData.forecasts.filter((f) => f.status === 'RAWAN_BASI');

  switch (intent) {
    case 'laba_rugi':
      return {
        intent,
        reply: [
          `📊 **Ringkasan Laporan Laba-Rugi (${finance.periodDays} Hari Terakhir)**`,
          `• **Omzet Penjualan:** ${formatRupiah(finance.totalRevenue)} (${finance.transactionCount} transaksi)`,
          `• **Total HPP (Bahan Baku Terpakai):** ${formatRupiah(finance.totalHpp)}`,
          `• **Laba Kotor:** ${formatRupiah(finance.grossProfit)} (Margin Kotor ${finance.grossMarginPct}%)`,
          `• **Biaya Operasional:** ${formatRupiah(finance.totalOperatingExpense)}`,
          `• **Laba Bersih:** ${formatRupiah(finance.netProfit)} (**Margin Bersih ${finance.netMarginPct}%**)`,
          `• **Rata-rata Nilai Transaksi:** ${formatRupiah(finance.avgOrderValue)}`,
          '',
          finance.netProfit > 0
            ? '✅ Kondisi usaha dalam keadaan **PROFIT**. Pencatatan digital ini sudah siap diekspor ke CSV untuk laporan ke investor/bank.'
            : '⚠️ Usaha masih mencatatkan rugi bersih. Evaluasi biaya operasional terbesar dan kurangi waste bahan baku.',
        ].join('\n'),
        suggestions: [
          'Menu apa yang paling laris dan paling untung?',
          'Apakah usaha saya layak mengajukan pinjaman modal?',
          'Bahan apa yang harus dibeli minggu ini?',
        ],
      };

    case 'menu_terlaris': {
      const top3 = finance.topMenus.slice(0, 3);
      const list = top3
        .map(
          (m, idx) =>
            `${idx + 1}. **${m.name}** — Terjual ${m.qtySold} porsi | Omzet ${formatRupiah(m.revenue)} | Laba Kotor ${formatRupiah(m.profit)}`
        )
        .join('\n');
      return {
        intent,
        reply: [
          `🏆 **Top 3 Menu Terlaris (${finance.businessName})**`,
          list || 'Belum ada data penjualan menu.',
          '',
          topMenu
            ? `💡 **Insight AI:** *${topMenu.name}* menjadi penyumbang omzet terbesar. Pastikan stok bahan bakunya selalu dijaga di atas Reorder Point agar tidak kehilangan penjualan di akhir pekan.`
            : '',
        ].join('\n'),
        suggestions: [
          'Berapa laba bersih periode ini?',
          'Bahan apa yang rawan basi?',
          'Berikan saran menaikkan profit!',
        ],
      };
    }

    case 'stok_prediksi': {
      const lines =
        criticalItems.length > 0
          ? criticalItems
              .map(
                (i) =>
                  `• **${i.name}** [${i.status}]: Sisa ${i.currentStock.toLocaleString('id-ID')} ${i.unit} (±${i.daysOfStockRemaining} hari). Rekomendasi beli **${i.recommendedOrderQty.toLocaleString('id-ID')} ${i.unit}** (~${formatRupiah(i.estimatedOrderCost)}).`
              )
              .join('\n')
          : '✅ Seluruh bahan baku saat ini berada di status aman.';
      return {
        intent,
        reply: [
          `🤖 **Prediksi Kebutuhan Stok AI (7 Hari ke Depan)**`,
          lines,
          '',
          `💰 **Estimasi Total Anggaran Belanja Bahan:** ${formatRupiah(forecastData.summary.totalEstimatedRestockBudget)}`,
          `📈 Perhitungan sudah memperhitungkan rata-rata pemakaian tertimbang & lonjakan penjualan akhir pekan.`,
        ].join('\n'),
        suggestions: [
          'Bahan apa yang rawan basi?',
          'Berapa rincian biaya operasional?',
          'Berapa laba bersih saat ini?',
        ],
      };
    }

    case 'rawan_basi': {
      const wasteLines =
        wasteItems.length > 0
          ? wasteItems
              .map(
                (w) =>
                  `• **${w.name}**: Sisa ${w.currentStock} ${w.unit}, kadaluarsa dalam **${w.daysToExpiry} hari**. Estimasi tidak terpakai ${w.potentialWasteQty} ${w.unit} (potensi rugi **${formatRupiah(w.potentialWasteCost)}**).`
              )
              .join('\n')
          : '✅ Tidak ada bahan baku yang terdeteksi rawan basi dalam 3 hari ke depan.';
      return {
        intent,
        reply: [
          `⚠️ **Deteksi Risiko Bahan Basi (AI Waste Alert)**`,
          wasteLines,
          '',
          wasteItems.length > 0
            ? `💡 **Rekomendasi Aksi:** Jalankan promo *"Happy Hour / Paket Bundling Diskon 15%"* hari ini untuk menu berbahan **${wasteItems.map((w) => w.name).join(', ')}** agar stok terserap dan mengurangi kebocoran HPP sebesar ${formatRupiah(forecastData.summary.totalPotentialWasteLoss)}.`
            : 'Pertahankan metode FIFO (First-In, First-Out) di dapur.',
        ].join('\n'),
        suggestions: [
          'Bahan apa yang harus segera dibeli?',
          'Berapa laba bersih sekarang?',
          'Berikan saran optimasi bisnis!',
        ],
      };
    }

    case 'pinjaman_modal':
      return {
        intent,
        reply: [
          `🏦 **Analisis Kelayakan Pinjaman Modal UMKM (KUR / Fintech)**`,
          `• **Skor Kelayakan (Bankability):** **${finance.bankability.score} / 100**`,
          `• **Status:** ${finance.bankability.status}`,
          `• **Estimasi Plafon Pinjaman Aman:** hingga **${formatRupiah(finance.bankability.recommendedLoanLimit)}**`,
          '',
          `**Faktor Penilaian:**`,
          ...finance.bankability.factors.map((f) => `• ${f}`),
          '',
          `📄 Anda dapat langsung menekan tombol **"Ekspor CSV"** di menu *Laporan Laba-Rugi* sebagai lampiran resmi pengajuan modal.`,
        ].join('\n'),
        suggestions: [
          'Berapa laba bersih saat ini?',
          'Berapa total biaya operasional?',
          'Berikan strategi menaikkan omzet!',
        ],
      };

    case 'pengeluaran': {
      const expLines = finance.expenseBreakdown
        .map((e) => `• **${e.category}:** ${formatRupiah(e.amount)}`)
        .join('\n');
      return {
        intent,
        reply: [
          `💸 **Rincian Biaya Operasional (${finance.periodDays} Hari)**`,
          expLines || 'Belum ada biaya operasional tercatat.',
          '',
          `• **Total Biaya Operasional:** ${formatRupiah(finance.totalOperatingExpense)}`,
          `• **Rasio Biaya Operasional terhadap Omzet:** ${finance.totalRevenue > 0 ? ((finance.totalOperatingExpense / finance.totalRevenue) * 100).toFixed(1) : 0}%`,
          `• **Belanja Restock Bahan (Arus Kas):** ${formatRupiah(finance.totalInventoryPurchase)}`,
        ].join('\n'),
        suggestions: [
          'Berapa laba bersih setelah dikurangi biaya?',
          'Apakah ada bahan baku yang rawan basi?',
          'Bagaimana cara menaikkan margin keuntungan?',
        ],
      };
    }

    case 'saran_bisnis':
      return {
        intent,
        reply: [
          `🚀 **Rekomendasi Strategis AI untuk ${finance.businessName}**`,
          `1. **Cegah Kebocoran Stok:** Prioritaskan belanja ${criticalItems.length} bahan kritis/menipis senilai ${formatRupiah(forecastData.summary.totalEstimatedRestockBudget)} sebelum akhir pekan.`,
          `2. **Kurangi Food Waste:** ${
            wasteItems.length > 0
              ? `Buat paket promo menu berbahan ${wasteItems[0].name} untuk menyelamatkan potensi rugi ${formatRupiah(forecastData.summary.totalPotentialWasteLoss)}.`
              : 'Pertahankan rotasi stok FIFO karena waste saat ini terkendali.'
          }`,
          `3. **Optimasi Menu Unggulan:** ${
            topMenu
              ? `Buat paket combo "${topMenu.name} + Snack" untuk menaikkan rata-rata nilai belanja dari ${formatRupiah(finance.avgOrderValue)} menjadi > Rp 45.000.`
              : 'Dorong bundling makanan dan minuman.'
          }`,
          `4. **Siapkan Ekspansi Modal:** Dengan skor kelayakan kredit ${finance.bankability.score}/100, laporan laba-rugi digital sudah siap dipresentasikan ke investor/bank.`,
        ].join('\n'),
        suggestions: [
          'Tampilkan laporan laba-rugi lengkap',
          'Cek prediksi stok 7 hari ke depan',
          'Cek kelayakan pinjaman modal',
        ],
      };

    default:
      return {
        intent: 'ringkasan',
        reply: [
          `Halo! Saya **Asisten AI Keuangan UMKM Pintar** untuk *${finance.businessName}*.`,
          `Ringkasan cepat saat ini:`,
          `• **Omzet:** ${formatRupiah(finance.totalRevenue)} | **Laba Bersih:** ${formatRupiah(finance.netProfit)} (${finance.netMarginPct}%)`,
          `• **Status Stok AI:** ${forecastData.summary.criticalCount} kritis, ${forecastData.summary.lowCount} menipis, ${forecastData.summary.wasteRiskCount} rawan basi`,
          `• **Skor Kelayakan Pinjaman Modal:** ${finance.bankability.score}/100`,
          '',
          `Silakan tanyakan seputar *laba-rugi, prediksi belanja stok, bahan rawan basi, menu terlaris,* atau *kelayakan kredit UMKM*!`,
        ].join('\n'),
        suggestions: [
          'Berapa laba bersih minggu ini?',
          'Bahan apa yang harus segera dibeli?',
          'Bahan apa yang rawan basi?',
          'Apakah usaha saya layak mengajukan pinjaman modal?',
        ],
      };
  }
}

export async function answerFinancialQuery(store, { message, geminiApiKey = '' }) {
  const cleanMsg = sanitizeText(message, 400);
  if (!cleanMsg) {
    throw new Error('Pesan pertanyaan tidak boleh kosong.');
  }

  const finance = generateIncomeStatement(store, { days: 30 });
  const forecastData = generateStockForecast(store, { horizonDays: 7 });
  const intent = detectIntent(cleanMsg);

  // Opsional: Mode Live LLM Gemini jika pengguna memasukkan API Key
  if (geminiApiKey && geminiApiKey.trim().length > 10) {
    try {
      const systemContext = JSON.stringify({
        usaha: finance.businessName,
        omzet: finance.totalRevenue,
        hpp: finance.totalHpp,
        labaKotor: finance.grossProfit,
        biayaOperasional: finance.totalOperatingExpense,
        labaBersih: finance.netProfit,
        marginBersihPersen: finance.netMarginPct,
        skorKelayakanKredit: finance.bankability.score,
        topMenu: finance.topMenus.slice(0, 3),
        ringkasanStokAI: forecastData.summary,
        bahanPerluPerhatian: forecastData.forecasts
          .filter((f) => f.status !== 'AMAN')
          .map((f) => ({
            nama: f.name,
            status: f.status,
            stok: `${f.currentStock} ${f.unit}`,
            sisaHari: f.daysOfStockRemaining,
            kadaluarsaHari: f.daysToExpiry,
            rekomendasiBeli: `${f.recommendedOrderQty} ${f.unit}`,
          })),
      });

      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiApiKey.trim())}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: `Anda adalah Asisten AI Laporan Laba-Rugi & Stok untuk aplikasi UMKM Pintar. Jawab singkat, jelas, dan akurat dalam Bahasa Indonesia berdasarkan data aktual berikut:\n${systemContext}\n\nPertanyaan pemilik UMKM: ${cleanMsg}`,
                  },
                ],
              },
            ],
          }),
          signal: AbortSignal.timeout(8000),
        }
      );

      if (resp.ok) {
        const data = await resp.json();
        const llmText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (llmText) {
          return {
            mode: 'gemini-live',
            intent,
            reply: llmText,
            suggestions: [
              'Berapa laba bersih saat ini?',
              'Bahan apa yang rawan basi?',
              'Apakah usaha ini layak pinjaman KUR?',
            ],
          };
        }
      }
    } catch {
      // Fallback otomatis ke engine lokal jika offline / timeout
    }
  }

  const localResult = buildLocalReply(intent, finance, forecastData);
  return {
    mode: 'local-ai-engine',
    ...localResult,
  };
}
