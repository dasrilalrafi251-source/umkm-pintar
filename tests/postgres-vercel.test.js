import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PostgresStore } from '../src/db/postgresStore.js';
import { createAppHandler } from '../src/server.js';
import vercelHandler from '../api/index.js';

/**
 * Mock Pool PostgreSQL ringan di memori untuk memverifikasi alur SQL,
 * transaksi atomik (BEGIN/FOR UPDATE/COMMIT/ROLLBACK), dan sesi persistent
 * tanpa harus terhubung ke server Postgres eksternal.
 */
function createMockPgPool() {
  const tables = {
    business_profile: [],
    users: [],
    sessions: [],
    ingredients: [],
    menu_items: [],
    menu_recipes: [],
    transactions: [],
    transaction_items: [],
    expenses: [],
    audit_logs: [],
  };
  const seqs = { trx_seq: 1001, exp_seq: 101, aud_seq: 1 };
  let txItemId = 1;

  const execSql = (sql, params = []) => {
    const q = sql.replace(/^--.*$/gm, '').trim();

    if (/^(BEGIN|COMMIT|ROLLBACK|CREATE |SELECT pg_advisory_xact_lock)/i.test(q)) {
      return { rows: [] };
    }
    if (/^TRUNCATE TABLE/i.test(q)) {
      for (const k of Object.keys(tables)) {
        if (k !== 'business_profile') tables[k] = [];
      }
      return { rows: [] };
    }
    if (/^SELECT COUNT\(\*\)::int AS cnt FROM users/i.test(q)) {
      return { rows: [{ cnt: tables.users.length }] };
    }
    if (/^SELECT nextval\('(\w+)'\)/i.test(q)) {
      const m = q.match(/nextval\('(\w+)'\)/i);
      const val = seqs[m[1]]++;
      return { rows: [{ seq: val }] };
    }
    if (/^SELECT setval\('(\w+)'/i.test(q)) {
      const m = q.match(/setval\('(\w+)'/i);
      seqs[m[1]] = Number(params[0]) + 1;
      return { rows: [{ setval: params[0] }] };
    }
    if (/^INSERT INTO business_profile/i.test(q)) {
      tables.business_profile = [
        {
          id: 1,
          name: params[0],
          owner: params[1],
          category: params[2],
          address: params[3],
          investor_partner: params[4],
        },
      ];
      return { rows: [] };
    }
    if (/^SELECT \* FROM business_profile WHERE id = 1/i.test(q)) {
      return { rows: tables.business_profile };
    }
    if (/^INSERT INTO users/i.test(q)) {
      tables.users.push({
        id: params[0],
        username: params[1],
        name: params[2],
        role: params[3],
        salt: params[4],
        password_hash: params[5],
      });
      return { rows: [] };
    }
    if (/^SELECT \* FROM users WHERE username = \$1/i.test(q)) {
      return { rows: tables.users.filter((u) => u.username === params[0]) };
    }
    if (/^INSERT INTO sessions/i.test(q)) {
      tables.sessions.push({
        token: params[0],
        user_id: params[1],
        username: params[2],
        name: params[3],
        role: params[4],
        expires_at: params[5],
      });
      return { rows: [] };
    }
    if (/^DELETE FROM sessions WHERE expires_at < \$1/i.test(q)) {
      tables.sessions = tables.sessions.filter((s) => Number(s.expires_at) >= Number(params[0]));
      return { rows: [] };
    }
    if (/^SELECT \* FROM sessions WHERE token = \$1/i.test(q)) {
      return { rows: tables.sessions.filter((s) => s.token === params[0]) };
    }
    if (/^DELETE FROM sessions WHERE token = \$1/i.test(q)) {
      const idx = tables.sessions.findIndex((s) => s.token === params[0]);
      if (idx === -1) return { rows: [] };
      const [removed] = tables.sessions.splice(idx, 1);
      return { rows: [removed] };
    }
    if (/^INSERT INTO ingredients/i.test(q)) {
      tables.ingredients.push({
        id: params[0],
        sort_order: params[1],
        name: params[2],
        unit: params[3],
        stock: params[4],
        min_stock: params[5],
        unit_cost: params[6],
        shelf_life_days: params[7],
        days_to_expiry: params[8],
        category: params[9],
      });
      return { rows: [] };
    }
    if (/^SELECT \* FROM ingredients WHERE id = ANY\(\$1\) FOR UPDATE/i.test(q)) {
      const ids = params[0] || [];
      return { rows: tables.ingredients.filter((i) => ids.includes(i.id)).map((i) => ({ ...i })) };
    }
    if (/^SELECT \* FROM ingredients WHERE id = \$1 FOR UPDATE/i.test(q)) {
      return { rows: tables.ingredients.filter((i) => i.id === params[0]).map((i) => ({ ...i })) };
    }
    if (/^SELECT \* FROM ingredients ORDER BY/i.test(q)) {
      return { rows: [...tables.ingredients].sort((a, b) => a.sort_order - b.sort_order) };
    }
    if (/^UPDATE ingredients SET stock = \$1 WHERE id = \$2/i.test(q)) {
      const ing = tables.ingredients.find((i) => i.id === params[1]);
      if (ing) ing.stock = params[0];
      return { rows: [] };
    }
    if (/^UPDATE ingredients SET stock = \$1, days_to_expiry = \$2 WHERE id = \$3/i.test(q)) {
      const ing = tables.ingredients.find((i) => i.id === params[2]);
      if (ing) {
        ing.stock = params[0];
        ing.days_to_expiry = params[1];
      }
      return { rows: [] };
    }
    if (/^INSERT INTO menu_items/i.test(q)) {
      tables.menu_items.push({
        id: params[0],
        sort_order: params[1],
        name: params[2],
        category: params[3],
        price: params[4],
        icon: params[5],
      });
      return { rows: [] };
    }
    if (/^SELECT \* FROM menu_items ORDER BY/i.test(q)) {
      return { rows: [...tables.menu_items].sort((a, b) => a.sort_order - b.sort_order) };
    }
    if (/^INSERT INTO menu_recipes/i.test(q)) {
      tables.menu_recipes.push({ menu_id: params[0], ingredient_id: params[1], qty: params[2] });
      return { rows: [] };
    }
    if (/^SELECT menu_id, ingredient_id, qty FROM menu_recipes/i.test(q)) {
      return { rows: [...tables.menu_recipes] };
    }
    if (/^INSERT INTO transactions/i.test(q)) {
      tables.transactions.push({
        id: params[0],
        seq_num: params[1],
        timestamp: params[2],
        cashier: params[3],
        payment_method: params[4],
        total_amount: params[5],
        total_hpp: params[6],
        gross_profit: params[7],
        cash_received: params[8],
        change_amount: params[9],
        cashier_id: params[10],
      });
      return { rows: [] };
    }
    if (q.startsWith('SELECT * FROM transactions WHERE cashier_id = $1')) {
      const rows = tables.transactions.filter((t) => t.cashier_id === params[0]);
      return { rows: rows.sort((a, b) => b.seq_num - a.seq_num).slice(0, params[1]) };
    }
    if (/^SELECT \* FROM transactions ORDER BY/i.test(q)) {
      const desc = /DESC/i.test(q);
      const sorted = [...tables.transactions].sort((a, b) =>
        desc ? b.seq_num - a.seq_num : a.seq_num - b.seq_num
      );
      return { rows: params[0] ? sorted.slice(0, params[0]) : sorted };
    }
    if (/^INSERT INTO transaction_items/i.test(q)) {
      tables.transaction_items.push({
        id: txItemId++,
        transaction_id: params[0],
        menu_id: params[1],
        name: params[2],
        qty: params[3],
        unit_price: params[4],
        unit_hpp: params[5],
        subtotal: params[6],
        total_hpp: params[7],
        recipe: JSON.parse(params[8]),
      });
      return { rows: [] };
    }
    if (/^SELECT \* FROM transaction_items WHERE transaction_id = ANY\(\$1\)/i.test(q)) {
      const ids = params[0] || [];
      return { rows: tables.transaction_items.filter((i) => ids.includes(i.transaction_id)) };
    }
    if (/^INSERT INTO expenses/i.test(q)) {
      tables.expenses.push({
        id: params[0],
        seq_num: params[1],
        timestamp: params[2],
        category: params[3],
        description: params[4],
        amount: params[5],
        recorded_by: params[6],
      });
      return { rows: [] };
    }
    if (/^SELECT \* FROM expenses ORDER BY/i.test(q)) {
      return { rows: [...tables.expenses].sort((a, b) => a.seq_num - b.seq_num) };
    }
    if (/^INSERT INTO audit_logs/i.test(q)) {
      tables.audit_logs.push({
        id: params[0],
        seq_num: params[1],
        timestamp: params[2],
        actor: params[3],
        role: params[4],
        action: params[5],
        detail: params[6],
        status: params[7],
      });
      return { rows: [] };
    }
    if (/^SELECT \* FROM audit_logs ORDER BY seq_num DESC/i.test(q)) {
      return { rows: [...tables.audit_logs].sort((a, b) => b.seq_num - a.seq_num).slice(0, 200) };
    }
    throw new Error('Unhandled SQL in mock: ' + q);
  };

  return {
    tables,
    async query(sql, params) {
      return execSql(sql, params);
    },
    async connect() {
      return {
        async query(sql, params) {
          return execSql(sql, params);
        },
        release() {},
      };
    },
  };
}

function invokeMockHttp(handler, { method = 'GET', url = '/api/health', headers = {}, body = null } = {}) {
  return new Promise((resolve) => {
    const req = new EventEmitter();
    req.method = method;
    req.url = url;
    req.headers = { host: 'umkm-pintar.vercel.app', ...headers };
    if (body !== null) {
      req.body = body;
    }

    let statusCode = 200;
    let resHeaders = {};
    const chunks = [];
    const res = {
      writeHead(code, hdrs = {}) {
        statusCode = code;
        resHeaders = hdrs;
      },
      end(data) {
        if (data) chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(String(data)));
        const raw = Buffer.concat(chunks).toString('utf-8');
        let json = null;
        try {
          json = JSON.parse(raw);
        } catch {}
        resolve({ statusCode, headers: resHeaders, text: raw, json });
      },
    };
    handler(req, res);
  });
}

describe('Integrasi PostgreSQL & Vercel Serverless - UMKM Pintar', () => {
  it('Transaksi difilter menurut ID akun sebelum batas jumlah, termasuk jika nama sama', async () => {
    const store = new PostgresStore({ pool: createMockPgPool() });
    const sale = { items: [{ menuId: 'menu-esteh', qty: 1 }], cashier: 'Nama Sama' };
    const mine = await store.createSale({ ...sale, cashierId: 'usr-kasir' });
    const other = await store.createSale({ ...sale, cashierId: 'usr-owner' });
    assert.equal((await store.getTransactions(1, 'usr-kasir'))[0].id, mine.id);
    assert.equal((await store.getTransactions(1))[0].id, other.id);
    assert.deepEqual(await store.getTransactions(10, 'unknown'), []);
  });

  it('PG-01: PostgresStore auto-seed, persistent session antar-instance, & transaksi POS atomik', async () => {
    const pool = createMockPgPool();
    const storeInstanceA = new PostgresStore({ pool });
    const storeInstanceB = new PostgresStore({ pool }); // Simulasi cold-start serverless baru

    // Login di Instance A
    const loginRes = await storeInstanceA.login('owner', 'owner123');
    assert.equal(loginRes.ok, true);

    // Token harus valid di Instance B (karena tersimpan di tabel sessions PostgreSQL)
    const verifiedSession = await storeInstanceB.verifyToken(loginRes.token);
    assert.ok(verifiedSession);
    assert.equal(verifiedSession.username, 'owner');

    const kopiBefore = (await storeInstanceB.getIngredients()).find((i) => i.id === 'ing-kopi').stock;
    const tx = await storeInstanceB.createSale({
      items: [{ menuId: 'menu-kopsu', qty: 2 }],
      paymentMethod: 'QRIS',
      cashier: verifiedSession.name,
      actor: verifiedSession.username,
      role: verifiedSession.role,
    });
    assert.ok(tx.id.startsWith('TRX-'));
    const kopiAfter = (await storeInstanceB.getIngredients()).find((i) => i.id === 'ing-kopi').stock;
    assert.equal(kopiBefore - kopiAfter, 36);

    // Gagal stok tidak boleh memotong bahan lain
    const gulaBefore = (await storeInstanceB.getIngredients()).find((i) => i.id === 'ing-gula-aren').stock;
    await assert.rejects(
      () => storeInstanceB.createSale({ items: [{ menuId: 'menu-kopsu', qty: 999 }] }),
      /tidak mencukupi/i
    );
    const gulaAfter = (await storeInstanceB.getIngredients()).find((i) => i.id === 'ing-gula-aren').stock;
    assert.equal(gulaAfter, gulaBefore);
  });

  it('PG-02: Handler Vercel (/api/index?__vpath=...) melayani health, login, RBAC & finance penuh lewat Postgres', async () => {
    const pool = createMockPgPool();
    const { handler } = createAppHandler({ pool });

    const health = await invokeMockHttp(handler, { url: '/api/index?__vpath=/api/health' });
    assert.equal(health.statusCode, 200);
    assert.equal(health.json.storage, 'postgresql');

    const loginKasir = await invokeMockHttp(handler, {
      method: 'POST',
      url: '/api/index?__vpath=/api/auth/login',
      body: { username: 'kasir', password: 'kasir123' },
    });
    assert.equal(loginKasir.statusCode, 200);

    const denied = await invokeMockHttp(handler, {
      url: '/api/security/audit-logs',
      headers: { authorization: `Bearer ${loginKasir.json.token}` },
    });
    assert.equal(denied.statusCode, 403);

    // Owner login + Finance + AI + CSV + Restock + Audit Log
    const loginOwner = await invokeMockHttp(handler, {
      method: 'POST',
      url: '/api/auth/login',
      body: { username: 'owner', password: 'owner123' },
    });
    assert.equal(loginOwner.statusCode, 200);
    const ownerHeaders = { authorization: `Bearer ${loginOwner.json.token}` };

    const restock = await invokeMockHttp(handler, {
      method: 'POST',
      url: '/api/ingredients/restock',
      headers: ownerHeaders,
      body: { ingredientId: 'ing-kopi', addedQty: 1000, newDaysToExpiry: 45 },
    });
    assert.equal(restock.statusCode, 200);

    const exp = await invokeMockHttp(handler, {
      method: 'POST',
      url: '/api/finance/expenses',
      headers: ownerHeaders,
      body: { category: 'Listrik', description: 'Token tambahan', amount: 150000 },
    });
    assert.equal(exp.statusCode, 201);

    const fin = await invokeMockHttp(handler, {
      url: '/api/finance/summary?days=30',
      headers: ownerHeaders,
    });
    assert.equal(fin.statusCode, 200);
    assert.ok(typeof fin.json.summary.netProfit === 'number');

    const forecast = await invokeMockHttp(handler, {
      url: '/api/ai/forecast?days=7',
      headers: ownerHeaders,
    });
    assert.equal(forecast.statusCode, 200);
    assert.ok(forecast.json.forecasts.length > 0);

    const chat = await invokeMockHttp(handler, {
      method: 'POST',
      url: '/api/ai/chat',
      headers: ownerHeaders,
      body: { message: 'Berapa laba bersih usaha saya?' },
    });
    assert.equal(chat.statusCode, 200);
    assert.equal(chat.json.intent, 'laba_rugi');

    const csv = await invokeMockHttp(handler, {
      url: '/api/finance/export.csv',
      headers: ownerHeaders,
    });
    assert.equal(csv.statusCode, 200);
    assert.ok(csv.text.includes('Laporan Laba-Rugi UMKM Pintar'));

    const audit = await invokeMockHttp(handler, {
      url: '/api/security/audit-logs',
      headers: ownerHeaders,
    });
    assert.equal(audit.statusCode, 200);
    assert.ok(audit.json.auditLogs.some((l) => l.action === 'RBAC_DENIED'));
  });

  it('PG-03: Vercel entrypoint (api/index.js) merespons health check tanpa error', async () => {
    const res = await invokeMockHttp(vercelHandler, { url: '/api/health' });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json.status, 'ok');
  });
});
