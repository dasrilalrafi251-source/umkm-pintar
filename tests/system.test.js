import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createAppServer } from '../src/server.js';

describe('Pengujian Sistem / End-to-End & Keamanan RBAC (System Testing)', () => {
  let server;
  let baseUrl;

  before(async () => {
    const app = createAppServer(); // in-memory isolated store
    server = app.server;
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('ST-01: Endpoint Health Check & aset Multi-Platform PWA tersedia (HTTP 200)', async () => {
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    const body = await health.json();
    assert.equal(body.status, 'ok');

    const manifest = await fetch(`${baseUrl}/manifest.json`);
    assert.equal(manifest.status, 200);
    const manifestJson = await manifest.json();
    assert.equal(manifestJson.short_name, 'UMKM Pintar');
  });

  it('ST-02: Keamanan Data — akses API terproteksi tanpa token ditolak (HTTP 401)', async () => {
    const res = await fetch(`${baseUrl}/api/finance/summary`);
    assert.equal(res.status, 401);
  });

  it('ST-03: Keamanan RBAC — Kasir dapat transaksi POS tetapi ditolak mengakses fitur Owner (HTTP 403)', async () => {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'kasir', password: 'kasir123' }),
    });
    assert.equal(loginRes.status, 200);
    const { token } = await loginRes.json();

    // Kasir boleh checkout POS
    const txRes = await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        items: [{ menuId: 'menu-esteh', qty: 1 }],
        paymentMethod: 'Tunai',
        cashReceived: 20000,
      }),
    });
    assert.equal(txRes.status, 201);
    const txData = await txRes.json();
    assert.equal(txData.transaction.change, 10000);

    // Kasir DITOLAK membuka audit keamanan & mencatat pengeluaran
    const auditDenied = await fetch(`${baseUrl}/api/security/audit-logs`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(auditDenied.status, 403);

    const expenseDenied = await fetch(`${baseUrl}/api/finance/expenses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ category: 'Lain-lain', description: 'Uji RBAC', amount: 50000 }),
    });
    assert.equal(expenseDenied.status, 403);
  });

  it('ST-04: Alur E2E Owner — Login -> Forecast AI -> Chatbot AI -> Ekspor CSV -> Audit Log', async () => {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'owner', password: 'owner123' }),
    });
    assert.equal(loginRes.status, 200);
    const { token } = await loginRes.json();
    const headers = { Authorization: `Bearer ${token}` };

    // 1. Cek AI Stock Forecast
    const forecastRes = await fetch(`${baseUrl}/api/ai/forecast?days=7`, { headers });
    assert.equal(forecastRes.status, 200);
    const forecastJson = await forecastRes.json();
    assert.ok(Array.isArray(forecastJson.forecasts) && forecastJson.forecasts.length > 0);

    // 2. Uji Chatbot Asisten Laba-Rugi
    const chatRes = await fetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Apakah usaha saya layak mengajukan pinjaman modal?' }),
    });
    assert.equal(chatRes.status, 200);
    const chatJson = await chatRes.json();
    assert.equal(chatJson.intent, 'pinjaman_modal');
    assert.ok(chatJson.reply.includes('Skor Kelayakan'));

    // 3. Unduh Laporan CSV Laba-Rugi
    const csvRes = await fetch(`${baseUrl}/api/finance/export.csv`, { headers });
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.ok(csvText.includes('Laporan Laba-Rugi UMKM Pintar'));

    // 4. Cek Audit Log merekam pelanggaran RBAC dari ST-03
    const auditRes = await fetch(`${baseUrl}/api/security/audit-logs`, { headers });
    assert.equal(auditRes.status, 200);
    const auditJson = await auditRes.json();
    assert.ok(
      auditJson.auditLogs.some((log) => log.action === 'RBAC_DENIED'),
      'Audit log harus merekam percobaan akses RBAC yang ditolak'
    );
  });

  it('ST-05: Kasir hanya menerima data struk dan transaksi akun sendiri', async () => {
    async function login(username) {
      const res = await fetch(baseUrl + '/api/auth/login', {
        method: 'POST', body: JSON.stringify({ username, password: username + '123' }),
      });
      const { token } = await res.json();
      return { Authorization: 'Bearer ' + token };
    }
    const headers = await login('kasir');
    const owner = await login('owner');
    for (const path of ['ingredients', 'finance/summary', 'finance/export.csv', 'ai/forecast', 'security/audit-logs']) {
      assert.equal((await fetch(baseUrl + '/api/' + path, { headers })).status, 403, path);
      assert.equal((await fetch(baseUrl + '/api/' + path, { headers: owner })).status, 200, path);
    }
    for (const path of ['ai/chat', 'finance/expenses', 'ingredients/restock', 'admin/reset-demo']) {
      assert.equal((await fetch(baseUrl + '/api/' + path, { headers, method: 'POST' })).status, 403, path);
    }
    const get = async (path, user = headers) => (await fetch(baseUrl + '/api/' + path, { headers: user })).json();
    const { businessProfile } = await get('auth/me');
    assert.deepEqual(Object.keys(businessProfile).sort(), ['address', 'name']);
    for (const m of (await get('menu')).menu) {
      assert.deepEqual(Object.keys(m).sort(), ['availablePortions', 'category', 'icon', 'id', 'name', 'price']);
    }
    assert.ok((await get('menu', owner)).menu[0].hpp > 0);
    const sell = async (auth) => {
      const res = await fetch(baseUrl + '/api/transactions', {
        method: 'POST', headers: auth,
        body: JSON.stringify({ cashierId: 'usr-owner', items: [{ menuId: 'menu-esteh', qty: 1 }] }),
      });
      assert.equal(res.status, 201);
      return (await res.json()).transaction;
    };
    const mine = await sell(headers);
    const theirs = await sell(owner);
    assert.ok(theirs.totalHpp > 0);
    const history = (await get('transactions?limit=100&cashierId=usr-owner')).transactions;
    assert.deepEqual(history[0], mine);
    assert.ok(history.every(t => t.cashier === mine.cashier && t.id !== theirs.id));
    assert.doesNotMatch(JSON.stringify([mine, history]), /hpp|profit|recipe|margin|unitCost|cashierId/i);
    assert.equal((await get('transactions?limit=1', owner)).transactions[0].id, theirs.id);
  });
});
