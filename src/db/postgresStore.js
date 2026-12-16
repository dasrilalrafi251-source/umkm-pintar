/**
 * PostgreSQL Store Adapter untuk UMKM Pintar (Vercel Serverless & Produksi).
 * Menyediakan persistensi transaksional atomik (BEGIN/COMMIT/ROLLBACK + row lock FOR UPDATE)
 * serta penyimpanan sesi login pada tabel PostgreSQL agar tahan cold-start serverless.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { createSeedData, hashPassword } from './seedData.js';
import { sanitizeText } from '../services/authService.js';
import { calculateMenuHpp } from '../services/posService.js';
import { exportIncomeStatementCsv, formatRupiah, generateIncomeStatement } from '../services/financeService.js';
import { generateStockForecast } from '../services/aiForecastService.js';
import { answerFinancialQuery } from '../services/aiChatbotService.js';

const { Pool } = pg;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SCHEMA_SQL = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf-8');
const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 jam

const poolCache = new Map();

function buildPool(connectionString) {
  if (poolCache.has(connectionString)) {
    return poolCache.get(connectionString);
  }
  const isLocal = /localhost|127\.0\.0\.1/.test(connectionString);
  const disableSsl = process.env.PGSSLMODE === 'disable' || /sslmode=disable/i.test(connectionString);
  const pool = new Pool({
    connectionString,
    max: 5,
    idleTimeoutMillis: 20000,
    connectionTimeoutMillis: 10000,
    ssl: disableSsl || isLocal ? false : { rejectUnauthorized: false },
  });
  poolCache.set(connectionString, pool);
  return pool;
}

function mapIngredientRow(row) {
  return {
    id: row.id,
    name: row.name,
    unit: row.unit,
    stock: Number(row.stock),
    minStock: Number(row.min_stock),
    unitCost: Number(row.unit_cost),
    shelfLifeDays: Number(row.shelf_life_days),
    daysToExpiry: Number(row.days_to_expiry),
    category: row.category,
  };
}

function mapExpenseRow(row) {
  return {
    id: row.id,
    timestamp: new Date(row.timestamp).toISOString(),
    category: row.category,
    description: row.description,
    amount: Number(row.amount),
    recordedBy: row.recorded_by,
  };
}

function mapAuditRow(row) {
  return {
    id: row.id,
    timestamp: new Date(row.timestamp).toISOString(),
    actor: row.actor,
    role: row.role,
    action: row.action,
    detail: row.detail,
    status: row.status,
  };
}

export class PostgresStore {
  constructor({ connectionString, pool = null, referenceDate = new Date() } = {}) {
    if (!connectionString && !pool) {
      throw new Error('DATABASE_URL / POSTGRES_URL wajib diisi untuk PostgresStore.');
    }
    this.connectionString = connectionString || 'custom-pool';
    this.pool = pool || buildPool(connectionString);
    this.referenceDate = referenceDate;
    this._initPromise = null;
  }

  getStorageType() {
    return 'postgresql';
  }

  async init() {
    if (this._initPromise) return this._initPromise;
    this._initPromise = (async () => {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(772026)');
        await client.query(SCHEMA_SQL);
        const { rows } = await client.query('SELECT COUNT(*)::int AS cnt FROM users');
        if (rows[0].cnt === 0) {
          await this._seedClient(client, this.referenceDate);
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        this._initPromise = null;
        throw err;
      } finally {
        client.release();
      }
    })();
    return this._initPromise;
  }

  async _seedClient(client, refDate = new Date()) {
    const seed = createSeedData(refDate);
    const bp = seed.businessProfile;

    await client.query(
      `INSERT INTO business_profile (id, name, owner, category, address, investor_partner)
       VALUES (1, $1, $2, $3, $4, $5)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         owner = EXCLUDED.owner,
         category = EXCLUDED.category,
         address = EXCLUDED.address,
         investor_partner = EXCLUDED.investor_partner`,
      [bp.name, bp.owner, bp.category, bp.address, bp.investorPartner]
    );

    for (const u of seed.users) {
      await client.query(
        `INSERT INTO users (id, username, name, role, salt, password_hash)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [u.id, u.username, u.name, u.role, u.salt, u.passwordHash]
      );
    }

    for (let idx = 0; idx < seed.ingredients.length; idx++) {
      const ing = seed.ingredients[idx];
      await client.query(
        `INSERT INTO ingredients (id, sort_order, name, unit, stock, min_stock, unit_cost, shelf_life_days, days_to_expiry, category)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [ing.id, idx + 1, ing.name, ing.unit, ing.stock, ing.minStock, ing.unitCost, ing.shelfLifeDays, ing.daysToExpiry, ing.category]
      );
    }

    for (let idx = 0; idx < seed.menuItems.length; idx++) {
      const m = seed.menuItems[idx];
      await client.query(
        `INSERT INTO menu_items (id, sort_order, name, category, price, icon)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [m.id, idx + 1, m.name, m.category, m.price, m.icon || '']
      );
      for (const r of m.recipe) {
        await client.query(
          `INSERT INTO menu_recipes (menu_id, ingredient_id, qty)
           VALUES ($1, $2, $3)`,
          [m.id, r.ingredientId, r.qty]
        );
      }
    }

    for (let idx = 0; idx < seed.transactions.length; idx++) {
      const tx = seed.transactions[idx];
      const seqNum = 1001 + idx;
      await client.query(
        `INSERT INTO transactions (id, seq_num, timestamp, cashier, payment_method, total_amount, total_hpp, gross_profit, cash_received, change_amount, cashier_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [tx.id, seqNum, tx.timestamp, tx.cashier, tx.paymentMethod, tx.totalAmount, tx.totalHpp, tx.grossProfit, tx.cashReceived, tx.change, tx.cashierId]
      );
      for (const it of tx.items) {
        await client.query(
          `INSERT INTO transaction_items (transaction_id, menu_id, name, qty, unit_price, unit_hpp, subtotal, total_hpp, recipe)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
          [tx.id, it.menuId, it.name, it.qty, it.unitPrice, it.unitHpp, it.subtotal, it.totalHpp, JSON.stringify(it.recipe || [])]
        );
      }
    }

    for (let idx = 0; idx < seed.expenses.length; idx++) {
      const exp = seed.expenses[idx];
      const seqNum = 101 + idx;
      await client.query(
        `INSERT INTO expenses (id, seq_num, timestamp, category, description, amount, recorded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [exp.id, seqNum, exp.timestamp, exp.category, exp.description, exp.amount, exp.recordedBy]
      );
    }

    for (let idx = 0; idx < seed.auditLogs.length; idx++) {
      const log = seed.auditLogs[idx];
      const seqNum = idx + 1;
      await client.query(
        `INSERT INTO audit_logs (id, seq_num, timestamp, actor, role, action, detail, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [log.id, seqNum, log.timestamp, log.actor, log.role, log.action, log.detail, log.status]
      );
    }

    await client.query(`SELECT setval('trx_seq', $1, true)`, [1000 + seed.transactions.length]);
    await client.query(`SELECT setval('exp_seq', $1, true)`, [100 + seed.expenses.length]);
    await client.query(`SELECT setval('aud_seq', $1, true)`, [Math.max(1, seed.auditLogs.length)]);
  }

  async _insertAuditLog(db, { actor, role, action, detail, status = 'SUCCESS' }) {
    const seqRes = await db.query(`SELECT nextval('aud_seq')::int AS seq`);
    const seqNum = seqRes.rows[0].seq;
    const id = `AUD-${seqNum}`;
    const ts = new Date().toISOString();
    await db.query(
      `INSERT INTO audit_logs (id, seq_num, timestamp, actor, role, action, detail, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, seqNum, ts, actor || 'anonymous', role || 'guest', action, detail, status]
    );
    return { id, timestamp: ts, actor: actor || 'anonymous', role: role || 'guest', action, detail, status };
  }

  async _readMenuAndIngredients(db = this.pool) {
    const [ingRes, menuRes, recRes] = await Promise.all([
      db.query('SELECT * FROM ingredients ORDER BY sort_order ASC, id ASC'),
      db.query('SELECT * FROM menu_items ORDER BY sort_order ASC, id ASC'),
      db.query('SELECT menu_id, ingredient_id, qty FROM menu_recipes ORDER BY menu_id ASC, ingredient_id ASC'),
    ]);

    const ingredients = ingRes.rows.map(mapIngredientRow);
    const recipeByMenu = new Map();
    for (const r of recRes.rows) {
      if (!recipeByMenu.has(r.menu_id)) recipeByMenu.set(r.menu_id, []);
      recipeByMenu.get(r.menu_id).push({ ingredientId: r.ingredient_id, qty: Number(r.qty) });
    }

    const menuItems = menuRes.rows.map((m) => ({
      id: m.id,
      name: m.name,
      category: m.category,
      price: Number(m.price),
      icon: m.icon,
      recipe: recipeByMenu.get(m.id) || [],
    }));

    return { ingredients, menuItems };
  }

  async _readTransactions(limit = null, cashierId = null) {
    let txRes;
    if (cashierId !== null) {
      txRes = await this.pool.query(
        'SELECT * FROM transactions WHERE cashier_id = $1 ORDER BY timestamp DESC, seq_num DESC LIMIT $2',
        [cashierId, limit]
      );
    } else if (limit) {
      txRes = await this.pool.query('SELECT * FROM transactions ORDER BY timestamp DESC, seq_num DESC LIMIT $1', [limit]);
    } else {
      txRes = await this.pool.query('SELECT * FROM transactions ORDER BY timestamp ASC, seq_num ASC');
    }
    if (txRes.rows.length === 0) return [];

    const txIds = txRes.rows.map((t) => t.id);
    const itemsRes = await this.pool.query(
      'SELECT * FROM transaction_items WHERE transaction_id = ANY($1) ORDER BY id ASC',
      [txIds]
    );

    const itemsByTx = new Map();
    for (const it of itemsRes.rows) {
      if (!itemsByTx.has(it.transaction_id)) itemsByTx.set(it.transaction_id, []);
      itemsByTx.get(it.transaction_id).push({
        menuId: it.menu_id,
        name: it.name,
        qty: Number(it.qty),
        unitPrice: Number(it.unit_price),
        unitHpp: Number(it.unit_hpp),
        subtotal: Number(it.subtotal),
        totalHpp: Number(it.total_hpp),
        recipe: Array.isArray(it.recipe) ? it.recipe : [],
      });
    }

    return txRes.rows.map((t) => ({
      id: t.id,
      timestamp: new Date(t.timestamp).toISOString(),
      cashier: t.cashier,
      cashierId: t.cashier_id,
      paymentMethod: t.payment_method,
      items: itemsByTx.get(t.id) || [],
      totalAmount: Number(t.total_amount),
      totalHpp: Number(t.total_hpp),
      grossProfit: Number(t.gross_profit),
      cashReceived: Number(t.cash_received),
      change: Number(t.change_amount),
    }));
  }

  async _readStateSnapshot() {
    await this.init();
    const [bp, { ingredients, menuItems }, transactions, expRes, audRes] = await Promise.all([
      this.getBusinessProfile(),
      this._readMenuAndIngredients(),
      this._readTransactions(null),
      this.pool.query('SELECT * FROM expenses ORDER BY timestamp ASC, seq_num ASC'),
      this.pool.query('SELECT * FROM audit_logs ORDER BY seq_num DESC LIMIT 200'),
    ]);
    return {
      state: {
        businessProfile: bp,
        ingredients,
        menuItems,
        transactions,
        expenses: expRes.rows.map(mapExpenseRow),
        auditLogs: audRes.rows.map(mapAuditRow),
      },
    };
  }

  async getBusinessProfile() {
    await this.init();
    const { rows } = await this.pool.query('SELECT * FROM business_profile WHERE id = 1');
    const r = rows[0];
    if (!r) {
      return {
        name: 'Kedai Kopi & Nasi Nusantara',
        owner: 'Budi Santoso',
        category: 'UMKM Kuliner & Minuman',
        address: 'Jl. RS Fatmawati No. 45, Jakarta Selatan',
        investorPartner: 'Nusantara Fintech MSME Fund (Seed Funding)',
      };
    }
    return {
      name: r.name,
      owner: r.owner,
      category: r.category,
      address: r.address,
      investorPartner: r.investor_partner,
    };
  }

  async login(username, password) {
    await this.init();
    const cleanUsername = sanitizeText(username, 50).toLowerCase();
    const { rows } = await this.pool.query('SELECT * FROM users WHERE username = $1 LIMIT 1', [cleanUsername]);
    const user = rows[0];

    if (!user || typeof password !== 'string') {
      await this._insertAuditLog(this.pool, {
        actor: cleanUsername || 'unknown',
        role: 'guest',
        action: 'LOGIN_FAILED',
        detail: `Percobaan login gagal untuk username "${cleanUsername}"`,
        status: 'DENIED',
      });
      return { ok: false, error: 'Username atau password salah.' };
    }

    const computedHash = hashPassword(password, user.salt);
    const a = Buffer.from(computedHash, 'hex');
    const b = Buffer.from(user.password_hash, 'hex');
    const valid = a.length === b.length && crypto.timingSafeEqual(a, b);

    if (!valid) {
      await this._insertAuditLog(this.pool, {
        actor: user.username,
        role: user.role,
        action: 'LOGIN_FAILED',
        detail: 'Password tidak cocok',
        status: 'DENIED',
      });
      return { ok: false, error: 'Username atau password salah.' };
    }

    const token = crypto.randomBytes(24).toString('hex');
    const expiresAt = Date.now() + SESSION_TTL_MS;

    await this.pool.query(
      `INSERT INTO sessions (token, user_id, username, name, role, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [token, user.id, user.username, user.name, user.role, expiresAt]
    );

    // Bersihkan sesi kadaluarsa secara berkala (non-blocking)
    this.pool.query('DELETE FROM sessions WHERE expires_at < $1', [Date.now()]).catch(() => {});

    await this._insertAuditLog(this.pool, {
      actor: user.username,
      role: user.role,
      action: 'LOGIN_SUCCESS',
      detail: `${user.name} berhasil masuk ke sistem`,
      status: 'SUCCESS',
    });

    return {
      ok: true,
      token,
      user: {
        id: user.id,
        username: user.username,
        name: user.name,
        role: user.role,
      },
    };
  }

  async verifyToken(token) {
    if (!token) return null;
    await this.init();
    const { rows } = await this.pool.query('SELECT * FROM sessions WHERE token = $1 LIMIT 1', [token]);
    const session = rows[0];
    if (!session) return null;
    if (Date.now() > Number(session.expires_at)) {
      await this.pool.query('DELETE FROM sessions WHERE token = $1', [token]);
      return null;
    }
    return {
      token: session.token,
      userId: session.user_id,
      username: session.username,
      name: session.name,
      role: session.role,
      expiresAt: Number(session.expires_at),
    };
  }

  async logout(token) {
    if (!token) return { ok: true };
    await this.init();
    const { rows } = await this.pool.query('DELETE FROM sessions WHERE token = $1 RETURNING *', [token]);
    const session = rows[0];
    if (session) {
      await this._insertAuditLog(this.pool, {
        actor: session.username,
        role: session.role,
        action: 'LOGOUT',
        detail: `${session.name} keluar dari sistem`,
        status: 'SUCCESS',
      });
    }
    return { ok: true };
  }

  async requireRole(session, allowedRoles) {
    if (!session) {
      return { ok: false, statusCode: 401, error: 'Autentikasi diperlukan. Silakan login terlebih dahulu.' };
    }
    if (!allowedRoles.includes(session.role)) {
      await this._insertAuditLog(this.pool, {
        actor: session.username,
        role: session.role,
        action: 'RBAC_DENIED',
        detail: `Akses ditolak untuk role "${session.role}" (butuh: ${allowedRoles.join(', ')})`,
        status: 'DENIED',
      });
      return { ok: false, statusCode: 403, error: 'Akses ditolak. Fitur ini hanya untuk Pemilik (Owner).' };
    }
    return { ok: true };
  }

  async getMenu() {
    await this.init();
    const { ingredients, menuItems } = await this._readMenuAndIngredients();
    const ingMap = new Map(ingredients.map((i) => [i.id, i]));

    return menuItems.map((menu) => {
      const hpp = calculateMenuHpp(menu, ingredients);
      let maxPortions = Infinity;
      const recipeDetails = menu.recipe.map((r) => {
        const ing = ingMap.get(r.ingredientId);
        const available = ing ? Math.floor(ing.stock / r.qty) : 0;
        if (available < maxPortions) maxPortions = available;
        return {
          ingredientId: r.ingredientId,
          ingredientName: ing ? ing.name : r.ingredientId,
          qty: r.qty,
          unit: ing ? ing.unit : '',
        };
      });

      return {
        ...menu,
        hpp,
        marginPerUnit: menu.price - hpp,
        marginPercent: menu.price > 0 ? Math.round(((menu.price - hpp) / menu.price) * 100) : 0,
        availablePortions: Number.isFinite(maxPortions) ? maxPortions : 0,
        recipeDetails,
      };
    });
  }

  async getTransactions(limit = 30, cashierId = null) {
    await this.init();
    return this._readTransactions(limit, cashierId);
  }

  async createSale({ items, paymentMethod = 'QRIS', cashReceived = 0, cashier = 'Kasir', cashierId = null, actor = 'kasir', role = 'kasir' }) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error('Keranjang belanja masih kosong.');
    }

    await this.init();
    const validMethods = ['Tunai', 'QRIS', 'Transfer'];
    const method = validMethods.includes(paymentMethod) ? paymentMethod : 'QRIS';

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const { ingredients, menuItems } = await this._readMenuAndIngredients(client);
      const menuMap = new Map(menuItems.map((m) => [m.id, m]));
      const requiredIngredients = new Map();
      const lineItems = [];

      for (const reqItem of items) {
        const menu = menuMap.get(reqItem.menuId);
        const qty = Number(reqItem.qty);
        if (!menu) {
          throw new Error(`Menu dengan ID "${reqItem.menuId}" tidak ditemukan.`);
        }
        if (!Number.isInteger(qty) || qty <= 0) {
          throw new Error(`Jumlah pesanan untuk "${menu.name}" harus bilangan bulat positif.`);
        }

        for (const r of menu.recipe) {
          requiredIngredients.set(r.ingredientId, (requiredIngredients.get(r.ingredientId) || 0) + r.qty * qty);
        }

        const unitHpp = calculateMenuHpp(menu, ingredients);
        lineItems.push({
          menuId: menu.id,
          name: menu.name,
          qty,
          unitPrice: menu.price,
          unitHpp,
          subtotal: menu.price * qty,
          totalHpp: unitHpp * qty,
          recipe: menu.recipe,
        });
      }

      // Kunci baris bahan baku (FOR UPDATE) agar bebas race-condition antar kasir
      const neededIds = Array.from(requiredIngredients.keys());
      const lockedRes = await client.query(
        'SELECT * FROM ingredients WHERE id = ANY($1) FOR UPDATE',
        [neededIds]
      );
      const lockedMap = new Map(lockedRes.rows.map((r) => [r.id, mapIngredientRow(r)]));

      for (const [ingId, needed] of requiredIngredients.entries()) {
        const ing = lockedMap.get(ingId);
        if (!ing || ing.stock < needed) {
          throw new Error(
            `Stok "${ing ? ing.name : ingId}" tidak mencukupi (butuh ${needed} ${ing ? ing.unit : ''}, tersisa ${ing ? ing.stock : 0} ${ing ? ing.unit : ''}).`
          );
        }
      }

      const totalAmount = lineItems.reduce((s, it) => s + it.subtotal, 0);
      const totalHpp = lineItems.reduce((s, it) => s + it.totalHpp, 0);
      const paidAmount = method === 'Tunai' ? Number(cashReceived) : totalAmount;

      if (method === 'Tunai' && (Number.isNaN(paidAmount) || paidAmount < totalAmount)) {
        throw new Error(`Uang tunai kurang. Total tagihan Rp ${totalAmount.toLocaleString('id-ID')}.`);
      }

      for (const [ingId, needed] of requiredIngredients.entries()) {
        const ing = lockedMap.get(ingId);
        const nextStock = Math.max(0, ing.stock - needed);
        await client.query('UPDATE ingredients SET stock = $1 WHERE id = $2', [nextStock, ingId]);
      }

      const seqRes = await client.query(`SELECT nextval('trx_seq')::int AS seq`);
      const seqNum = seqRes.rows[0].seq;
      const tx = {
        id: `TRX-${seqNum}`,
        timestamp: new Date().toISOString(),
        cashierId,
        cashier: sanitizeText(cashier, 60) || 'Kasir',
        paymentMethod: method,
        items: lineItems,
        totalAmount,
        totalHpp,
        grossProfit: totalAmount - totalHpp,
        cashReceived: paidAmount,
        change: method === 'Tunai' ? paidAmount - totalAmount : 0,
      };

      await client.query(
        `INSERT INTO transactions (id, seq_num, timestamp, cashier, payment_method, total_amount, total_hpp, gross_profit, cash_received, change_amount, cashier_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [tx.id, seqNum, tx.timestamp, tx.cashier, tx.paymentMethod, tx.totalAmount, tx.totalHpp, tx.grossProfit, tx.cashReceived, tx.change, tx.cashierId]
      );

      for (const it of lineItems) {
        await client.query(
          `INSERT INTO transaction_items (transaction_id, menu_id, name, qty, unit_price, unit_hpp, subtotal, total_hpp, recipe)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
          [tx.id, it.menuId, it.name, it.qty, it.unitPrice, it.unitHpp, it.subtotal, it.totalHpp, JSON.stringify(it.recipe || [])]
        );
      }

      await this._insertAuditLog(client, {
        actor,
        role,
        action: 'POS_TRANSACTION',
        detail: `Transaksi ${tx.id} sebesar Rp ${totalAmount.toLocaleString('id-ID')} (${method}), stok bahan otomatis terpotong.`,
        status: 'SUCCESS',
      });

      await client.query('COMMIT');
      return tx;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async getIngredients() {
    await this.init();
    const { rows } = await this.pool.query('SELECT * FROM ingredients ORDER BY sort_order ASC, id ASC');
    return rows.map(mapIngredientRow);
  }

  async restockIngredient({ ingredientId, addedQty, newDaysToExpiry, recordAsExpense = true, actor = 'owner', role = 'owner' }) {
    const qty = Number(addedQty);
    if (Number.isNaN(qty) || qty <= 0) {
      throw new Error('Jumlah restock harus lebih besar dari 0.');
    }

    await this.init();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query('SELECT * FROM ingredients WHERE id = $1 FOR UPDATE', [ingredientId]);
      if (rows.length === 0) {
        throw new Error('Bahan baku tidak ditemukan.');
      }

      const ing = mapIngredientRow(rows[0]);
      ing.stock += qty;
      ing.daysToExpiry = newDaysToExpiry && Number(newDaysToExpiry) > 0 ? Number(newDaysToExpiry) : ing.shelfLifeDays;

      await client.query(
        'UPDATE ingredients SET stock = $1, days_to_expiry = $2 WHERE id = $3',
        [ing.stock, ing.daysToExpiry, ing.id]
      );

      const totalCost = Math.round(qty * ing.unitCost);
      if (recordAsExpense) {
        const expSeqRes = await client.query(`SELECT nextval('exp_seq')::int AS seq`);
        const expSeq = expSeqRes.rows[0].seq;
        await client.query(
          `INSERT INTO expenses (id, seq_num, timestamp, category, description, amount, recorded_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [`EXP-${expSeq}`, expSeq, new Date().toISOString(), 'Pembelian Bahan Baku', `Restock ${ing.name} (+${qty} ${ing.unit})`, totalCost, actor]
        );
      }

      await this._insertAuditLog(client, {
        actor,
        role,
        action: 'STOCK_RESTOCK',
        detail: `Restock ${ing.name} sebanyak +${qty} ${ing.unit} (Rp ${totalCost.toLocaleString('id-ID')})`,
        status: 'SUCCESS',
      });

      await client.query('COMMIT');
      return { ingredient: ing, totalCost };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async getFinanceSummary(days = 30) {
    const snapshot = await this._readStateSnapshot();
    const summary = generateIncomeStatement(snapshot, { days });
    return {
      summary,
      expenses: [...snapshot.state.expenses].reverse(),
    };
  }

  async recordExpense({ category, description, amount, actor = 'owner', role = 'owner' }) {
    const cleanCategory = sanitizeText(category, 60);
    const cleanDesc = sanitizeText(description, 150);
    const numAmount = Number(amount);

    if (!cleanCategory) throw new Error('Kategori pengeluaran wajib diisi.');
    if (!cleanDesc) throw new Error('Deskripsi pengeluaran wajib diisi.');
    if (Number.isNaN(numAmount) || numAmount <= 0) {
      throw new Error('Nominal pengeluaran harus berupa angka lebih dari 0.');
    }

    await this.init();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const seqRes = await client.query(`SELECT nextval('exp_seq')::int AS seq`);
      const seqNum = seqRes.rows[0].seq;
      const entry = {
        id: `EXP-${seqNum}`,
        timestamp: new Date().toISOString(),
        category: cleanCategory,
        description: cleanDesc,
        amount: Math.round(numAmount),
        recordedBy: actor,
      };

      await client.query(
        `INSERT INTO expenses (id, seq_num, timestamp, category, description, amount, recorded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [entry.id, seqNum, entry.timestamp, entry.category, entry.description, entry.amount, entry.recordedBy]
      );

      await this._insertAuditLog(client, {
        actor,
        role,
        action: 'EXPENSE_RECORDED',
        detail: `Catat pengeluaran ${cleanCategory}: ${cleanDesc} (${formatRupiah(numAmount)})`,
        status: 'SUCCESS',
      });

      await client.query('COMMIT');
      return entry;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async exportFinanceCsv(days = 30) {
    const snapshot = await this._readStateSnapshot();
    const statement = generateIncomeStatement(snapshot, { days });
    return exportIncomeStatementCsv(statement);
  }

  async getStockForecast(horizonDays = 7) {
    const snapshot = await this._readStateSnapshot();
    return generateStockForecast(snapshot, { horizonDays });
  }

  async chatFinancial({ message, geminiApiKey = '' }) {
    const snapshot = await this._readStateSnapshot();
    return answerFinancialQuery(snapshot, { message, geminiApiKey });
  }

  async getAuditLogs() {
    await this.init();
    const { rows } = await this.pool.query('SELECT * FROM audit_logs ORDER BY seq_num DESC LIMIT 200');
    return rows.map(mapAuditRow);
  }

  async resetDemo() {
    await this.init();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'TRUNCATE TABLE transaction_items, transactions, menu_recipes, menu_items, ingredients, expenses, audit_logs, sessions, users RESTART IDENTITY CASCADE'
      );
      await this._seedClient(client, new Date());
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }
}
