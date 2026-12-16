const state = {
  token: localStorage.getItem('umkm_token') || '',
  user: null,
  businessProfile: null,
  menu: [],
  ingredients: [],
  transactions: [],
  finance: null,
  expenses: [],
  forecast: null,
  auditLogs: [],
  cart: [],
  activeCategory: 'ALL',
  activeTab: 'dashboard',
};

const TAB_META = {
  riwayat: ['Riwayat Saya', 'Lihat hingga 100 transaksi terakhir akun ini dan cetak ulang struk.'],
  dashboard: ['Dashboard Owner', 'Pantau omzet, stok bahan baku, dan prediksi AI secara real-time.'],
  pos: ['Kasir POS Digital', 'Proses transaksi cepat dan potong stok bahan baku otomatis sesuai resep.'],
  stok: ['Manajemen Stok & Resep', 'Kontrol bahan baku, umur simpan, dan HPP tiap menu kuliner.'],
  keuangan: ['Laporan Laba-Rugi & Kelayakan Modal', 'Pembukuan otomatis siap ekspor untuk pengajuan pinjaman modal / investor.'],
  forecast: ['AI Prediksi Stok Bahan Baku', 'Forecasting kebutuhan 7–14 hari & peringatan bahan rawan basi.'],
  chatbot: ['Chatbot Asisten Laporan Laba-Rugi', 'Tanyakan kondisi keuangan, stok, dan strategi profit dengan bahasa alami.'],
  audit: ['Audit Keamanan & RBAC', 'Log aktivitas keamanan data dan pencegahan manipulasi transaksi kasir.'],
};

function fmtRp(num) {
  const n = Math.round(Number(num) || 0);
  return (n < 0 ? '-Rp ' : 'Rp ') + Math.abs(n).toLocaleString('id-ID');
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderMarkdownLite(text) {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>');
}

function showToast(msg, isError = false) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.style.background = isError ? '#dc2626' : '#0f172a';
  el.classList.remove('hidden');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add('hidden'), 3200);
}

async function api(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (state.token) {
    headers.Authorization = `Bearer ${state.token}`;
  }
  if (options.body && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  const resp = await fetch(url, { ...options, headers });
  const data = await resp.json().catch(() => ({ ok: false, error: 'Respons server tidak valid.' }));
  if (!resp.ok) {
    if (resp.status === 401 && url !== '/api/auth/login') {
      logoutLocal();
    }
    throw new Error(data.error || 'Terjadi kesalahan API.');
  }
  return data;
}

function logoutLocal() {
  document.getElementById('app-shell').classList.add('hidden');
  if (localStorage.getItem('umkm_token') === state.token) localStorage.removeItem('umkm_token');
  // Muat dokumen bersih agar chat, laporan, keranjang dan struk sesi lama hilang.
  window.location.reload();
}

window.addEventListener('storage', (event) => {
  if (event.key === 'umkm_token' || event.key === null) window.location.reload();
});

function canOpen(tabName) {
  if (!state.user || !Object.hasOwn(TAB_META, tabName)) return false;
  return state.user.role === 'owner' ? tabName !== 'riwayat' : ['pos', 'riwayat'].includes(tabName);
}

function applyRoleVisibility() {
  const isOwner = state.user.role === 'owner';
  document.getElementById('app-shell').dataset.role = state.user.role;
  document.getElementById('role-badge').textContent = isOwner ? 'Owner' : 'Kasir';
  document.querySelectorAll('.owner-only').forEach((el) => el.classList.toggle('hidden', !isOwner));
  document.querySelectorAll('[data-tab]').forEach((el) => el.classList.toggle('hidden', !canOpen(el.dataset.tab)));
  switchTab(isOwner ? 'dashboard' : 'pos');
}

function switchTab(tabName) {
  if (!canOpen(tabName)) return;
  state.activeTab = tabName;
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
  const target = document.getElementById(`tab-${tabName}`);
  if (target) target.classList.add('active');

  document.querySelectorAll('.nav-item, .mnav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });

  const [title, sub] = tabName === 'pos' && state.user.role === 'kasir'
    ? ['Dashboard Kasir', state.user.name + ' · Pilih menu dan terima pembayaran.']
    : TAB_META[tabName] || ['UMKM Pintar', ''];
  document.getElementById('page-title').textContent = title;
  document.getElementById('page-subtitle').textContent = sub;
}

function renderHistory() {
  const history = document.getElementById('cashier-history');
  history.innerHTML = state.transactions.map((tx) => `
    <article class="sale-row">
      <div>
        <strong>${escapeHtml(tx.id)}</strong>
        <span class="badge badge-teal">${escapeHtml(tx.paymentMethod)}</span>
        <p class="muted small">${new Date(tx.timestamp).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}</p>
        <div class="small">${tx.items.map((it) => it.qty + ' × ' + escapeHtml(it.name)).join(' · ')}</div>
      </div>
      <div class="sale-total">
        <strong>${fmtRp(tx.totalAmount)}</strong>
        <button class="btn btn-outline btn-sm" data-receipt="${escapeHtml(tx.id)}">Lihat struk</button>
      </div>
    </article>`).join('') || '<p class="muted">Belum ada transaksi dari akun ini.</p>';
}

async function loadAllData() {
  if (state.user.role === 'kasir') {
    const [menu, history] = await Promise.all([api('/api/menu'), api('/api/transactions?limit=100')]);
    state.menu = menu.menu;
    state.transactions = history.transactions;
    renderPos();
    renderHistory();
    return;
  }
  const horizon = document.getElementById('forecast-horizon')?.value || '7';
  const [menuRes, ingRes, txRes, finRes, fcRes] = await Promise.all([
    api('/api/menu'),
    api('/api/ingredients'),
    api('/api/transactions?limit=25'),
    api('/api/finance/summary?days=30'),
    api(`/api/ai/forecast?days=${horizon}`),
  ]);

  state.menu = menuRes.menu;
  state.ingredients = ingRes.ingredients;
  state.transactions = txRes.transactions;
  state.finance = finRes.summary;
  state.expenses = finRes.expenses;
  state.forecast = fcRes;

  if (state.user?.role === 'owner') {
    const auditRes = await api('/api/security/audit-logs');
    state.auditLogs = auditRes.auditLogs;
  }

  renderDashboard();
  renderPos();
  renderStock();
  renderFinance();
  renderForecast();
  renderAudit();
}

function renderDashboard() {
  const f = state.finance;
  const fc = state.forecast.summary;

  document.getElementById('dashboard-kpis').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">Omzet (30 Hari)</div>
      <div class="kpi-value">${fmtRp(f.totalRevenue)}</div>
      <div class="kpi-sub">${f.transactionCount} transaksi • Rata-rata ${fmtRp(f.avgOrderValue)}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Laba Bersih</div>
      <div class="kpi-value" style="color:${f.netProfit >= 0 ? '#0f766e' : '#dc2626'}">${fmtRp(f.netProfit)}</div>
      <div class="kpi-sub">Margin Bersih ${f.netMarginPct}% (Kotor ${f.grossMarginPct}%)</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Peringatan AI Stok</div>
      <div class="kpi-value">${fc.criticalCount + fc.lowCount} Belanja • ${fc.wasteRiskCount} Rawan Basi</div>
      <div class="kpi-sub">Estimasi belanja: ${fmtRp(fc.totalEstimatedRestockBudget)}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Skor Kelayakan Kredit</div>
      <div class="kpi-value">${f.bankability.score} / 100</div>
      <div class="kpi-sub">${escapeHtml(f.bankability.status)}</div>
    </div>
  `;

  // Bar Chart 14 Hari
  const trend = f.dailyTrend.slice(-14);
  const maxRev = Math.max(...trend.map((d) => d.revenue), 1);
  document.getElementById('revenue-chart').innerHTML = trend
    .map((d) => {
      const h = Math.max(12, Math.round((d.revenue / maxRev) * 165));
      const label = d.date.slice(5);
      return `
        <div class="bar-col" title="${d.date}: ${fmtRp(d.revenue)} (${d.orders} transaksi)">
          <div class="bar-fill" style="height:${h}px"></div>
          <span class="bar-label">${label}</span>
        </div>
      `;
    })
    .join('');

  // Alerts
  const alerts = state.forecast.forecasts.filter((x) => x.status !== 'AMAN').slice(0, 4);
  document.getElementById('dashboard-alerts').innerHTML =
    alerts.length > 0
      ? alerts
          .map(
            (a) => `
          <div class="alert-item ${a.status}">
            <div class="row-between">
              <strong>${escapeHtml(a.name)}</strong>
              <span class="badge ${a.status === 'KRITIS' ? 'badge-danger' : a.status === 'RAWAN_BASI' ? 'badge-amber' : 'badge-teal'}">${a.status.replace('_', ' ')}</span>
            </div>
            <div class="small muted" style="margin-top:4px">${escapeHtml(a.recommendation)}</div>
          </div>
        `
          )
          .join('')
      : '<p class="muted small">Semua stok dalam kondisi aman.</p>';

  // Top menus
  document.getElementById('dashboard-top-menus').innerHTML = `
    <table>
      <thead><tr><th>Menu</th><th>Terjual</th><th>Omzet</th><th>Laba Kotor</th></tr></thead>
      <tbody>
        ${f.topMenus
          .slice(0, 5)
          .map(
            (m) => `
          <tr>
            <td><strong>${escapeHtml(m.name)}</strong></td>
            <td>${m.qtySold} porsi</td>
            <td>${fmtRp(m.revenue)}</td>
            <td>${fmtRp(m.profit)}</td>
          </tr>
        `
          )
          .join('')}
      </tbody>
    </table>
  `;

  // Recent transactions
  document.getElementById('dashboard-recent-tx').innerHTML = `
    <table>
      <thead><tr><th>ID</th><th>Waktu</th><th>Metode</th><th>Total</th></tr></thead>
      <tbody>
        ${state.transactions
          .slice(0, 6)
          .map(
            (t) => `
          <tr>
            <td><strong>${escapeHtml(t.id)}</strong></td>
            <td>${new Date(t.timestamp).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })}</td>
            <td><span class="badge badge-teal">${escapeHtml(t.paymentMethod)}</span></td>
            <td>${fmtRp(t.totalAmount)}</td>
          </tr>
        `
          )
          .join('')}
      </tbody>
    </table>
  `;
}

function getMenuIconSvg(menu) {
  const id = menu.id || '';
  if (id.includes('kopsu')) {
    return `<svg class="menu-svg" viewBox="0 0 48 48" fill="none"><rect width="48" height="48" rx="14" fill="#FEF3C7"/><path d="M15 16h18l-2.2 21a2 2 0 0 1-2 1.8H19.2a2 2 0 0 1-2-1.8L15 16Z" fill="#92400E"/><path d="M15.8 23h16.4l-1.4 14a1.5 1.5 0 0 1-1.5 1.3H18.7a1.5 1.5 0 0 1-1.5-1.3L15.8 23Z" fill="#D97706"/><path d="M13 16h22a2 2 0 0 0-2-2H15a2 2 0 0 0-2 2Z" fill="#0F766E"/><path d="M26 14l3-6h3" stroke="#0F766E" stroke-width="2.5" stroke-linecap="round"/></svg>`;
  }
  if (id.includes('americano')) {
    return `<svg class="menu-svg" viewBox="0 0 48 48" fill="none"><rect width="48" height="48" rx="14" fill="#DBEAFE"/><path d="M15 15h18l-2.4 22a2 2 0 0 1-2 1.8h-9.2a2 2 0 0 1-2-1.8L15 15Z" fill="#1E293B"/><rect x="19" y="19" width="5" height="5" rx="1" fill="#93C5FD"/><rect x="25" y="23" width="5" height="5" rx="1" fill="#BFDBFE"/><path d="M13 15h22" stroke="#0F766E" stroke-width="3" stroke-linecap="round"/><path d="M24 15V9" stroke="#0F766E" stroke-width="2.5" stroke-linecap="round"/></svg>`;
  }
  if (id.includes('esteh')) {
    return `<svg class="menu-svg" viewBox="0 0 48 48" fill="none"><rect width="48" height="48" rx="14" fill="#DCFCE7"/><path d="M15 17h18l-2 20a2 2 0 0 1-2 1.8h-10a2 2 0 0 1-2-1.8L15 17Z" fill="#B45309"/><path d="M15 17h18v5H15v-5Z" fill="#F59E0B"/><path d="M25 14c0-3 3-6 7-6-1 4-3 6-7 6Z" fill="#15803D"/><path d="M23 14c0-2.5-2.5-4.5-5.5-4.5.8 3 2.5 4.5 5.5 4.5Z" fill="#22C55E"/></svg>`;
  }
  if (id.includes('ayam')) {
    return `<svg class="menu-svg" viewBox="0 0 48 48" fill="none"><rect width="48" height="48" rx="14" fill="#FEE2E2"/><path d="M10 27h28a14 14 0 0 1-28 0Z" fill="#0F766E"/><ellipse cx="24" cy="25" rx="12" ry="6" fill="#F8FAFC"/><ellipse cx="22" cy="22" rx="7" ry="4.5" fill="#D97706"/><circle cx="30" cy="24" r="3" fill="#DC2626"/><path d="M14 38h20" stroke="#0F766E" stroke-width="2.5" stroke-linecap="round"/></svg>`;
  }
  if (id.includes('telur')) {
    return `<svg class="menu-svg" viewBox="0 0 48 48" fill="none"><rect width="48" height="48" rx="14" fill="#FEF9C3"/><circle cx="24" cy="25" r="14" fill="#E2E8F0"/><circle cx="24" cy="25" r="10.5" fill="#FFFFFF"/><path d="M17 24c0-4 3-7 7-7s7 3 7 7c0 3.5-3 6.5-7 6.5S17 27.5 17 24Z" fill="#FFFBEB" stroke="#D97706" stroke-width="1.5"/><circle cx="24" cy="24" r="4.2" fill="#F59E0B"/></svg>`;
  }
  if (id.includes('pisang')) {
    return `<svg class="menu-svg" viewBox="0 0 48 48" fill="none"><rect width="48" height="48" rx="14" fill="#FFEDD5"/><ellipse cx="24" cy="32" rx="15" ry="5" fill="#CBD5E1"/><rect x="13" y="21" width="14" height="7" rx="3.5" transform="rotate(-18 13 21)" fill="#D97706"/><rect x="20" y="24" width="15" height="7" rx="3.5" transform="rotate(-8 20 24)" fill="#F59E0B"/><path d="M17 23c2 1 6 2 9 1" stroke="#78350F" stroke-width="1.6" stroke-linecap="round"/></svg>`;
  }
  return `<svg class="menu-svg" viewBox="0 0 48 48" fill="none"><rect width="48" height="48" rx="14" fill="#CCFBF1"/><circle cx="24" cy="24" r="12" stroke="#0F766E" stroke-width="2.5"/><circle cx="24" cy="24" r="6" fill="#0F766E"/></svg>`;
}

function renderPos() {
  const filtered =
    state.activeCategory === 'ALL'
      ? state.menu
      : state.menu.filter((m) => m.category === state.activeCategory);

  document.getElementById('pos-menu-grid').innerHTML = filtered
    .map(
      (m) => `
      <div class="menu-card">
        <div class="menu-icon">${getMenuIconSvg(m)}</div>
        <div class="menu-title">${escapeHtml(m.name)}</div>
        <div class="menu-price">${fmtRp(m.price)}</div>
        <div class="menu-meta"><strong>${m.availablePortions > 0 ? m.availablePortions + ' porsi tersedia' : 'Habis'}</strong>${state.user.role === 'owner' ? ' • Margin ' + m.marginPercent + '%' : ''}</div>
        <button class="btn btn-primary btn-sm" data-add-menu="${m.id}" ${m.availablePortions <= 0 ? 'disabled' : ''}>
          + Tambah
        </button>
      </div>
    `
    )
    .join('');

  renderCart();
}

function renderCart() {
  const wrap = document.getElementById('pos-cart-items');
  const checkoutBtn = document.getElementById('btn-checkout');

  const jump = document.getElementById('jump-cart');
  const count = state.cart.reduce((n, item) => n + item.qty, 0);
  jump.classList.toggle('hidden', count === 0);
  jump.textContent = 'Lihat keranjang (' + count + ') · ' + fmtRp(state.cart.reduce((n, item) => n + item.qty * item.price, 0));
  if (state.cart.length === 0) {
    wrap.innerHTML = '<p class="muted small center">Pilih menu untuk mulai transaksi.</p>';
    document.getElementById('cart-hpp').textContent = 'Rp 0';
    document.getElementById('cart-total').textContent = 'Rp 0';
    checkoutBtn.disabled = true;
    return;
  }

  let total = 0;
  let totalHpp = 0;
  wrap.innerHTML = state.cart
    .map((item) => {
      total += item.price * item.qty;
      if (state.user.role === 'owner') totalHpp += item.hpp * item.qty;
      return `
        <div class="cart-item">
          <div>
            <div class="bold small">${escapeHtml(item.name)}</div>
            <div class="muted small">${fmtRp(item.price)} × ${item.qty}</div>
          </div>
          <div class="qty-controls">
            <button class="qty-btn" data-cart-dec="${item.menuId}">−</button>
            <span>${item.qty}</span>
            <button class="qty-btn" data-cart-inc="${item.menuId}">+</button>
          </div>
        </div>
      `;
    })
    .join('');

  document.getElementById('cart-hpp').textContent = fmtRp(totalHpp);
  document.getElementById('cart-total').textContent = fmtRp(total);
  checkoutBtn.disabled = false;
}

function renderStock() {
  const isOwner = state.user?.role === 'owner';
  const forecastMap = new Map(state.forecast.forecasts.map((f) => [f.ingredientId, f]));

  document.getElementById('stock-table-wrap').innerHTML = `
    <table>
      <thead>
        <tr>
          <th>Bahan Baku</th>
          <th>Stok Saat Ini</th>
          <th>Min. Stok</th>
          <th>Kadaluarsa</th>
          <th>Harga Satuan</th>
          <th>Status AI</th>
          ${isOwner ? '<th>Aksi</th>' : ''}
        </tr>
      </thead>
      <tbody>
        ${state.ingredients
          .map((ing) => {
            const fc = forecastMap.get(ing.id);
            const status = fc?.status || 'AMAN';
            const badgeClass =
              status === 'KRITIS'
                ? 'badge-danger'
                : status === 'RAWAN_BASI'
                ? 'badge-amber'
                : status === 'MENIPIS'
                ? 'badge-teal'
                : 'badge-success';
            return `
              <tr>
                <td><strong>${escapeHtml(ing.name)}</strong><div class="small muted">${escapeHtml(ing.category)}</div></td>
                <td><strong>${ing.stock.toLocaleString('id-ID')} ${escapeHtml(ing.unit)}</strong></td>
                <td>${ing.minStock.toLocaleString('id-ID')} ${escapeHtml(ing.unit)}</td>
                <td>${ing.daysToExpiry} hari</td>
                <td>${fmtRp(ing.unitCost)} / ${escapeHtml(ing.unit)}</td>
                <td><span class="badge ${badgeClass}">${status.replace('_', ' ')}</span></td>
                ${
                  isOwner
                    ? `<td><button class="btn btn-outline btn-xs" data-restock-id="${ing.id}">+ Restock</button></td>`
                    : ''
                }
              </tr>
            `;
          })
          .join('')}
      </tbody>
    </table>
  `;

  document.getElementById('recipe-table-wrap').innerHTML = `
    <table>
      <thead>
        <tr><th>Menu</th><th>Harga Jual</th><th>HPP Bahan</th><th>Margin</th><th>Komposisi Resep (BOM)</th></tr>
      </thead>
      <tbody>
        ${state.menu
          .map(
            (m) => `
          <tr>
            <td><strong>${m.icon} ${escapeHtml(m.name)}</strong></td>
            <td>${fmtRp(m.price)}</td>
            <td>${fmtRp(m.hpp)}</td>
            <td><span class="badge badge-success">${fmtRp(m.marginPerUnit)} (${m.marginPercent}%)</span></td>
            <td class="small">${m.recipeDetails.map((r) => `${escapeHtml(r.ingredientName)} (${r.qty} ${escapeHtml(r.unit)})`).join(', ')}</td>
          </tr>
        `
          )
          .join('')}
      </tbody>
    </table>
  `;
}

function renderFinance() {
  const f = state.finance;
  document.getElementById('finance-kpis').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">Total Pendapatan (Omzet)</div>
      <div class="kpi-value">${fmtRp(f.totalRevenue)}</div>
      <div class="kpi-sub">${f.transactionCount} transaksi tercatat</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">HPP (Bahan Baku Terpakai)</div>
      <div class="kpi-value">${fmtRp(f.totalHpp)}</div>
      <div class="kpi-sub">Laba Kotor: ${fmtRp(f.grossProfit)} (${f.grossMarginPct}%)</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Biaya Operasional</div>
      <div class="kpi-value">${fmtRp(f.totalOperatingExpense)}</div>
      <div class="kpi-sub">Sewa, listrik, gaji, kemasan</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Laba Bersih (Net Profit)</div>
      <div class="kpi-value" style="color:${f.netProfit >= 0 ? '#0f766e' : '#dc2626'}">${fmtRp(f.netProfit)}</div>
      <div class="kpi-sub">Margin Bersih: ${f.netMarginPct}%</div>
    </div>
  `;

  document.getElementById('income-statement-box').innerHTML = `
    <div class="statement-row"><span>Pendapatan Penjualan (Omzet)</span><strong>${fmtRp(f.totalRevenue)}</strong></div>
    <div class="statement-row"><span>Harga Pokok Penjualan (HPP)</span><span>(${fmtRp(f.totalHpp)})</span></div>
    <div class="statement-row"><span><strong>Laba Kotor (Gross Profit)</strong></span><strong>${fmtRp(f.grossProfit)}</strong></div>
    ${f.expenseBreakdown
      .map((e) => `<div class="statement-row"><span class="muted">• Biaya ${escapeHtml(e.category)}</span><span>(${fmtRp(e.amount)})</span></div>`)
      .join('')}
    <div class="statement-row highlight"><span>Laba Bersih (Net Profit)</span><span style="color:#0f766e">${fmtRp(f.netProfit)}</span></div>
    <div class="statement-row"><span class="muted">Belanja Restock Bahan (Arus Kas)</span><span>${fmtRp(f.totalInventoryPurchase)}</span></div>
    <div class="statement-row"><span class="muted">Arus Kas Bersih</span><strong>${fmtRp(f.netCashFlow)}</strong></div>
  `;

  document.getElementById('bankability-box').innerHTML = `
    <div class="row-between">
      <span class="bold">Skor Kelayakan Pinjaman Modal</span>
      <span class="bold" style="font-size:1.3rem;color:#0f766e">${f.bankability.score} / 100</span>
    </div>
    <div class="score-bar-bg"><div class="score-bar-fill" style="width:${f.bankability.score}%"></div></div>
    <p><span class="badge badge-success">${escapeHtml(f.bankability.status)}</span></p>
    <p class="small">Estimasi Plafon Pinjaman Aman (KUR / Fintech MSME): <strong>${fmtRp(f.bankability.recommendedLoanLimit)}</strong></p>
    <ul class="small muted" style="padding-left:18px;margin:8px 0 0">
      ${f.bankability.factors.map((fac) => `<li>${escapeHtml(fac)}</li>`).join('')}
    </ul>
  `;

  document.getElementById('expenses-list-wrap').innerHTML = `
    <table>
      <thead><tr><th>Tanggal</th><th>Kategori</th><th>Keterangan</th><th>Nominal</th></tr></thead>
      <tbody>
        ${state.expenses
          .slice(0, 12)
          .map(
            (e) => `
          <tr>
            <td>${new Date(e.timestamp).toLocaleDateString('id-ID')}</td>
            <td><span class="badge badge-amber">${escapeHtml(e.category)}</span></td>
            <td>${escapeHtml(e.description)}</td>
            <td><strong>${fmtRp(e.amount)}</strong></td>
          </tr>
        `
          )
          .join('')}
      </tbody>
    </table>
  `;
}

function renderForecast() {
  const { summary, forecasts } = state.forecast;
  document.getElementById('forecast-model-info').textContent = `${summary.modelName} • Horizon ${summary.horizonDays} hari`;

  document.getElementById('forecast-kpis').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">Bahan Kritis / Menipis</div>
      <div class="kpi-value" style="color:#dc2626">${summary.criticalCount} Kritis • ${summary.lowCount} Menipis</div>
      <div class="kpi-sub">Perlu segera dijadwalkan restock</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Estimasi Anggaran Belanja</div>
      <div class="kpi-value">${fmtRp(summary.totalEstimatedRestockBudget)}</div>
      <div class="kpi-sub">Untuk kebutuhan ${summary.horizonDays} hari + safety stock</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Peringatan Rawan Basi</div>
      <div class="kpi-value" style="color:#d97706">${summary.wasteRiskCount} Bahan</div>
      <div class="kpi-sub">Potensi rugi food waste: ${fmtRp(summary.totalPotentialWasteLoss)}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Bahan Status Aman</div>
      <div class="kpi-value" style="color:#15803d">${summary.safeCount} Bahan</div>
      <div class="kpi-sub">Cukup tanpa risiko kadaluarsa</div>
    </div>
  `;

  document.getElementById('forecast-table-wrap').innerHTML = `
    <table>
      <thead>
        <tr>
          <th>Bahan Baku</th>
          <th>Stok / Sisa Hari</th>
          <th>Pemakaian/Hari</th>
          <th>Prediksi ${summary.horizonDays} Hari</th>
          <th>Rekomendasi Beli AI</th>
          <th>Status & Saran Aksi</th>
        </tr>
      </thead>
      <tbody>
        ${forecasts
          .map((item) => {
            const badgeClass =
              item.status === 'KRITIS'
                ? 'badge-danger'
                : item.status === 'RAWAN_BASI'
                ? 'badge-amber'
                : item.status === 'MENIPIS'
                ? 'badge-teal'
                : 'badge-success';
            return `
              <tr>
                <td><strong>${escapeHtml(item.name)}</strong><div class="small muted">Exp: ${item.daysToExpiry} hari • Weekend ${item.weekendMultiplier}x</div></td>
                <td>${item.currentStock.toLocaleString('id-ID')} ${escapeHtml(item.unit)}<div class="small muted">±${item.daysOfStockRemaining} hari</div></td>
                <td>${item.avgDailyUsage} ${escapeHtml(item.unit)}</td>
                <td><strong>${item.projectedHorizonUsage.toLocaleString('id-ID')} ${escapeHtml(item.unit)}</strong></td>
                <td>
                  ${
                    item.recommendedOrderQty > 0
                      ? `<strong>+${item.recommendedOrderQty.toLocaleString('id-ID')} ${escapeHtml(item.unit)}</strong><div class="small muted">${fmtRp(item.estimatedOrderCost)}</div>`
                      : '<span class="muted">Tidak perlu beli</span>'
                  }
                </td>
                <td>
                  <span class="badge ${badgeClass}">${item.status.replace('_', ' ')}</span>
                  <div class="small muted" style="margin-top:4px">${escapeHtml(item.recommendation)}</div>
                </td>
              </tr>
            `;
          })
          .join('')}
      </tbody>
    </table>
  `;
}

function renderAudit() {
  if (state.user?.role !== 'owner') return;
  document.getElementById('audit-table-wrap').innerHTML = `
    <table>
      <thead><tr><th>Waktu</th><th>Aktor</th><th>Role</th><th>Aksi</th><th>Detail</th><th>Status</th></tr></thead>
      <tbody>
        ${state.auditLogs
          .slice(0, 30)
          .map(
            (a) => `
          <tr>
            <td class="small">${new Date(a.timestamp).toLocaleString('id-ID')}</td>
            <td><strong>${escapeHtml(a.actor)}</strong></td>
            <td>${escapeHtml(a.role)}</td>
            <td><code>${escapeHtml(a.action)}</code></td>
            <td class="small">${escapeHtml(a.detail)}</td>
            <td><span class="badge ${a.status === 'SUCCESS' ? 'badge-success' : 'badge-danger'}">${escapeHtml(a.status)}</span></td>
          </tr>
        `
          )
          .join('')}
      </tbody>
    </table>
  `;
}

// CHATBOT FUNCTIONS
function appendChatMessage(role, text, meta = '') {
  const container = document.getElementById('chat-messages');
  const div = document.createElement('div');
  div.className = `msg ${role === 'user' ? 'msg-user' : 'msg-ai'}`;
  div.innerHTML =
    (role === 'user' ? escapeHtml(text) : renderMarkdownLite(text)) +
    (meta ? `<div class="msg-meta">${escapeHtml(meta)}</div>` : '');
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;
}

function renderChatSuggestions(suggestions) {
  const wrap = document.getElementById('chat-suggestions');
  wrap.innerHTML = (suggestions || [])
    .map((s) => `<button type="button" class="btn-chip" data-chat-q="${escapeHtml(s)}">${escapeHtml(s)}</button>`)
    .join('');
}

async function sendChatMessage(text) {
  appendChatMessage('user', text);
  const geminiApiKey = document.getElementById('gemini-api-key')?.value || '';
  try {
    const res = await api('/api/ai/chat', {
      method: 'POST',
      body: JSON.stringify({ message: text, geminiApiKey }),
    });
    appendChatMessage('ai', res.reply, `Mode: ${res.mode} • Intent: ${res.intent}`);
    renderChatSuggestions(res.suggestions);
  } catch (err) {
    appendChatMessage('ai', `Maaf, terjadi kesalahan: ${err.message}`);
  }
}

async function initSession() {
  if (!state.token) return;
  try {
    const me = await api('/api/auth/me');
    state.user = me.user;
    state.businessProfile = me.businessProfile;

    document.getElementById('sidebar-business-name').textContent = me.businessProfile.name;
    document.getElementById('sidebar-user-name').textContent = me.user.name;
    document.getElementById('sidebar-user-role').textContent = me.user.role;
    applyRoleVisibility();

    document.getElementById('login-view').classList.add('hidden');
    document.getElementById('app-shell').classList.remove('hidden');

    await loadAllData();

    // Welcome chat message once
    if (state.user.role === 'owner' && document.getElementById('chat-messages').children.length === 0) {
      await sendChatMessage('Halo, berikan ringkasan usaha saya');
    }
  } catch {
    logoutLocal();
  }
}

// EVENT LISTENERS
document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = document.getElementById('login-username').value;
  const password = document.getElementById('login-password').value;
  const errEl = document.getElementById('login-error');
  errEl.classList.add('hidden');

  try {
    const res = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    state.token = res.token;
    localStorage.setItem('umkm_token', res.token);
    await initSession();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
  }
});

document.querySelectorAll('[data-demo-user]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.getElementById('login-username').value = btn.dataset.demoUser;
    document.getElementById('login-password').value = btn.dataset.demoPass;
    document.getElementById('login-form').requestSubmit();
  });
});

async function handleLogout() {
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch {
    // ignore
  }
  logoutLocal();
}

document.getElementById('btn-logout').addEventListener('click', handleLogout);
document.getElementById('btn-logout-mobile').addEventListener('click', handleLogout);
document.getElementById('btn-refresh').addEventListener('click', async () => {
  await loadAllData();
  showToast('Data diperbarui!');
});

document.addEventListener('click', (e) => {
  const receiptBtn = e.target.closest('[data-receipt]');
  if (receiptBtn) {
    const tx = state.transactions.find((t) => t.id === receiptBtn.dataset.receipt);
    if (tx) showReceipt(tx, true);
    return;
  }
  const navBtn = e.target.closest('[data-tab]');
  if (navBtn) {
    switchTab(navBtn.dataset.tab);
    return;
  }
  const jumpBtn = e.target.closest('[data-jump]');
  if (jumpBtn) {
    switchTab(jumpBtn.dataset.jump);
    return;
  }
  const catBtn = e.target.closest('[data-cat]');
  if (catBtn) {
    state.activeCategory = catBtn.dataset.cat;
    document.querySelectorAll('[data-cat]').forEach((p) => p.classList.toggle('active', p === catBtn));
    renderPos();
    return;
  }
  const addMenuBtn = e.target.closest('[data-add-menu]');
  if (addMenuBtn) {
    const menuId = addMenuBtn.dataset.addMenu;
    const menu = state.menu.find((m) => m.id === menuId);
    if (!menu) return;
    const existing = state.cart.find((c) => c.menuId === menuId);
    if (existing) {
      existing.qty += 1;
    } else {
      state.cart.push({ menuId: menu.id, name: menu.name, price: menu.price, hpp: menu.hpp, qty: 1 });
    }
    renderCart();
    return;
  }
  const incBtn = e.target.closest('[data-cart-inc]');
  if (incBtn) {
    const item = state.cart.find((c) => c.menuId === incBtn.dataset.cartInc);
    if (item) item.qty += 1;
    renderCart();
    return;
  }
  const decBtn = e.target.closest('[data-cart-dec]');
  if (decBtn) {
    const idx = state.cart.findIndex((c) => c.menuId === decBtn.dataset.cartDec);
    if (idx !== -1) {
      state.cart[idx].qty -= 1;
      if (state.cart[idx].qty <= 0) state.cart.splice(idx, 1);
    }
    renderCart();
    return;
  }
  const restockBtn = e.target.closest('[data-restock-id]');
  if (restockBtn) {
    const ing = state.ingredients.find((i) => i.id === restockBtn.dataset.restockId);
    if (!ing) return;
    document.getElementById('restock-ing-id').value = ing.id;
    document.getElementById('restock-ing-label').textContent = `${ing.name} (Stok saat ini: ${ing.stock} ${ing.unit})`;
    document.getElementById('restock-unit-label').textContent = ing.unit;
    document.getElementById('restock-qty').value = Math.max(10, ing.minStock);
    document.getElementById('restock-expiry').value = ing.shelfLifeDays;
    document.getElementById('restock-modal').classList.remove('hidden');
    return;
  }
  const chatSuggest = e.target.closest('[data-chat-q]');
  if (chatSuggest) {
    sendChatMessage(chatSuggest.dataset.chatQ);
  }
});

document.getElementById('btn-clear-cart').addEventListener('click', () => {
  state.cart = [];
  renderCart();
});

document.getElementById('pos-payment-method').addEventListener('change', (e) => {
  document.getElementById('cash-input-wrap').classList.toggle('hidden', e.target.value !== 'Tunai');
});

document.getElementById('jump-cart').addEventListener('click', () => {
  document.getElementById('cart-panel').scrollIntoView({ block: 'start' });
});

function showReceipt(tx, reprint = false) {
  document.getElementById('receipt-title').textContent = reprint ? 'Salinan struk' : 'Pembayaran berhasil';
  document.getElementById('ok-receipt-modal').textContent = reprint ? 'Kembali ke riwayat' : 'Transaksi baru';
  const receiptLines = [
    `================================`,
    `  ${state.businessProfile.name.toUpperCase()}`,
    `  ${state.businessProfile.address}`,
    `================================`,
    `No. Struk : ${tx.id}`,
    `Waktu     : ${new Date(tx.timestamp).toLocaleString('id-ID')}`,
    `Kasir     : ${tx.cashier}`,
    `Bayar     : ${tx.paymentMethod}`,
    `--------------------------------`,
    ...tx.items.map((it) => `${it.name}\n  ${it.qty} x ${fmtRp(it.unitPrice)} = ${fmtRp(it.subtotal)}`),
    `--------------------------------`,
    `TOTAL     : ${fmtRp(tx.totalAmount)}`,
    `DIBAYAR   : ${fmtRp(tx.cashReceived)}`,
    `KEMBALI   : ${fmtRp(tx.change)}`,
    `================================`,
    `Terima kasih! Stok bahan otomatis diperbarui.`,
  ].join('\n');

  document.getElementById('receipt-content').textContent = receiptLines;
  document.getElementById('receipt-modal').classList.remove('hidden');
}

document.getElementById('btn-checkout').addEventListener('click', async () => {
  const checkout = document.getElementById('btn-checkout');
  if (checkout.disabled) return;
  checkout.disabled = true;
  const paymentMethod = document.getElementById('pos-payment-method').value;
  const cashReceived = Number(document.getElementById('pos-cash-received').value || 0);
  try {
    const res = await api('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        items: state.cart.map((c) => ({ menuId: c.menuId, qty: c.qty })),
        paymentMethod,
        cashReceived,
      }),
    });
    const tx = res.transaction;
    state.cart = [];
    document.getElementById('pos-cash-received').value = '';
    renderCart();
    showReceipt(tx);
    showToast(`Transaksi ${tx.id} berhasil!`);
    await loadAllData().catch(() => showToast('Pembayaran berhasil. Muat ulang untuk menyegarkan data.', true));
  } catch (err) {
    renderCart();
    showToast(err.message, true);
  }
});

['close-receipt-modal', 'ok-receipt-modal'].forEach((id) => {
  document.getElementById(id).addEventListener('click', () => {
    document.getElementById('receipt-modal').classList.add('hidden');
  });
});

['close-restock-modal', 'cancel-restock-modal'].forEach((id) => {
  document.getElementById(id).addEventListener('click', () => {
    document.getElementById('restock-modal').classList.add('hidden');
  });
});

document.getElementById('restock-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/ingredients/restock', {
      method: 'POST',
      body: JSON.stringify({
        ingredientId: document.getElementById('restock-ing-id').value,
        addedQty: Number(document.getElementById('restock-qty').value),
        newDaysToExpiry: Number(document.getElementById('restock-expiry').value),
        recordAsExpense: document.getElementById('restock-record-exp').checked,
      }),
    });
    document.getElementById('restock-modal').classList.add('hidden');
    await loadAllData();
    showToast('Stok bahan baku berhasil ditambahkan!');
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('expense-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/finance/expenses', {
      method: 'POST',
      body: JSON.stringify({
        category: document.getElementById('exp-category').value,
        description: document.getElementById('exp-desc').value,
        amount: Number(document.getElementById('exp-amount').value),
      }),
    });
    document.getElementById('exp-desc').value = '';
    document.getElementById('exp-amount').value = '';
    await loadAllData();
    showToast('Pengeluaran operasional dicatat!');
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('btn-export-csv').addEventListener('click', async () => {
  try {
    const resp = await fetch('/api/finance/export.csv?days=30', {
      headers: { Authorization: `Bearer ${state.token}` },
    });
    if (!resp.ok) throw new Error('Gagal mengunduh CSV.');
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'laporan-laba-rugi-umkm-pintar.csv';
    a.click();
    URL.revokeObjectURL(url);
    showToast('Laporan Laba-Rugi CSV diunduh!');
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('forecast-horizon').addEventListener('change', async () => {
  await loadAllData();
});

document.getElementById('chat-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = document.getElementById('chat-input');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  await sendChatMessage(text);
});

document.getElementById('btn-reset-demo').addEventListener('click', async () => {
  if (!confirm('Reset seluruh data transaksi & stok ke data awal demo?')) return;
  try {
    await api('/api/admin/reset-demo', { method: 'POST' });
    await loadAllData();
    showToast('Data demo berhasil direset!');
  } catch (err) {
    showToast(err.message, true);
  }
});

// Register PWA Service Worker
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

initSession();
