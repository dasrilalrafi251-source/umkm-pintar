import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LocalStoreAdapter } from './db/localAdapter.js';
import { PostgresStore } from './db/postgresStore.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req) {
  // Vercel terkadang sudah mem-parsing req.body sebelum handler dipanggil
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      return req.body;
    }
    if (typeof req.body === 'string') {
      const trimmed = req.body.trim();
      return trimmed ? JSON.parse(trimmed) : {};
    }
  }

  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    totalBytes += chunk.length;
    if (totalBytes > 1024 * 1024) {
      throw new Error('Payload terlalu besar (maksimal 1MB).');
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error('Format JSON tidak valid.');
  }
}

function getBearerToken(req) {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return '';
}

// Hanya data untuk memilih menu dan mencetak struk yang keluar dari API kasir.
function cashierMenu({ id, name, category, price, icon, availablePortions }) {
  return { id, name, category, price, icon, availablePortions };
}

function cashierReceipt({ id, timestamp, cashier, paymentMethod, totalAmount, cashReceived, change, items }) {
  return {
    id, timestamp, cashier, paymentMethod, totalAmount, cashReceived, change,
    items: items.map(({ menuId, name, qty, unitPrice, subtotal }) => ({ menuId, name, qty, unitPrice, subtotal })),
  };
}

export function createAppHandler({
  filePath = null,
  databaseUrl = null,
  pool = null,
  referenceDate = new Date(),
} = {}) {
  const backend =
    databaseUrl || pool
      ? new PostgresStore({ connectionString: databaseUrl, pool, referenceDate })
      : new LocalStoreAdapter({ filePath, referenceDate });

  const handler = async (req, res) => {
    try {
      const rawUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const vpath = rawUrl.searchParams.get('__vpath');
      const pathname = rawUrl.pathname === '/api/index' && vpath ? vpath : rawUrl.pathname;
      const reqUrl = rawUrl;
      const method = req.method;

      // Health check endpoint (sekalian menginisialisasi skema PostgreSQL jika aktif)
      if (pathname === '/api/health' && method === 'GET') {
        await backend.init();
        return sendJson(res, 200, {
          status: 'ok',
          app: 'UMKM Pintar',
          version: '1.0.0',
          storage: backend.getStorageType(),
          timestamp: new Date().toISOString(),
        });
      }

      // Auth endpoints
      if (pathname === '/api/auth/login' && method === 'POST') {
        const body = await readJsonBody(req);
        const result = await backend.login(body.username, body.password);
        return sendJson(res, result.ok ? 200 : 401, result);
      }

      if (pathname === '/api/auth/logout' && method === 'POST') {
        const token = getBearerToken(req);
        return sendJson(res, 200, await backend.logout(token));
      }

      // API Routes requiring authentication
      if (pathname.startsWith('/api/')) {
        const session = await backend.verifyToken(getBearerToken(req));
        if (!session) {
          return sendJson(res, 401, {
            ok: false,
            error: 'Sesi tidak valid atau telah berakhir. Silakan login kembali.',
          });
        }

        const isOwner = session.role === 'owner';
        if (pathname === '/api/auth/me' && method === 'GET') {
          const businessProfile = await backend.getBusinessProfile();
          return sendJson(res, 200, {
            ok: true,
            user: {
              id: session.userId,
              username: session.username,
              name: session.name,
              role: session.role,
            },
            businessProfile: isOwner ? businessProfile : { name: businessProfile.name, address: businessProfile.address },
          });
        }

        // POS: Menu list & Checkout (owner + kasir)
        if (pathname === '/api/menu' && method === 'GET') {
          const menu = await backend.getMenu();
          return sendJson(res, 200, { ok: true, menu: isOwner ? menu : menu.map(cashierMenu) });
        }

        if (pathname === '/api/transactions' && method === 'GET') {
          const limit = Math.max(1, Math.min(100, parseInt(reqUrl.searchParams.get('limit'), 10) || 30));
          const list = await backend.getTransactions(limit, isOwner ? null : session.userId);
          return sendJson(res, 200, { ok: true, transactions: isOwner ? list : list.map(cashierReceipt) });
        }

        if (pathname === '/api/transactions' && method === 'POST') {
          const body = await readJsonBody(req);
          const tx = await backend.createSale({
            items: body.items,
            paymentMethod: body.paymentMethod,
            cashReceived: body.cashReceived,
            cashier: session.name,
            cashierId: session.userId,
            actor: session.username,
            role: session.role,
          });
          return sendJson(res, 201, { ok: true, transaction: isOwner ? tx : cashierReceipt(tx) });
        }

        // Semua rute setelah POS, termasuk rute baru, hanya untuk pemilik.
        const access = await backend.requireRole(session, ['owner']);
        if (!access.ok) return sendJson(res, access.statusCode, access);

        // Inventory / Stock
        if (pathname === '/api/ingredients' && method === 'GET') {
          const ingredients = await backend.getIngredients();
          return sendJson(res, 200, { ok: true, ingredients });
        }

        if (pathname === '/api/ingredients/restock' && method === 'POST') {
          const body = await readJsonBody(req);
          const result = await backend.restockIngredient({
            ingredientId: body.ingredientId,
            addedQty: body.addedQty,
            newDaysToExpiry: body.newDaysToExpiry,
            recordAsExpense: body.recordAsExpense !== false,
            actor: session.name,
            role: session.role,
          });
          return sendJson(res, 200, { ok: true, ...result });
        }

        // Finance & Income Statement
        if (pathname === '/api/finance/summary' && method === 'GET') {
          const days = Math.min(365, Math.max(1, Number(reqUrl.searchParams.get('days')) || 30));
          const { summary, expenses } = await backend.getFinanceSummary(days);
          return sendJson(res, 200, { ok: true, summary, expenses });
        }

        if (pathname === '/api/finance/expenses' && method === 'POST') {
          const body = await readJsonBody(req);
          const expense = await backend.recordExpense({
            category: body.category,
            description: body.description,
            amount: body.amount,
            actor: session.name,
            role: session.role,
          });
          return sendJson(res, 201, { ok: true, expense });
        }

        if (pathname === '/api/finance/export.csv' && method === 'GET') {
          const days = Math.min(365, Math.max(1, Number(reqUrl.searchParams.get('days')) || 30));
          const csv = await backend.exportFinanceCsv(days);
          res.writeHead(200, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="laporan-laba-rugi-umkm-pintar.csv"',
          });
          return res.end(csv);
        }

        // AI Stock Forecasting
        if (pathname === '/api/ai/forecast' && method === 'GET') {
          const horizonDays = Math.min(30, Math.max(1, Number(reqUrl.searchParams.get('days')) || 7));
          const data = await backend.getStockForecast(horizonDays);
          return sendJson(res, 200, { ok: true, ...data });
        }

        // AI Chatbot Financial Assistant
        if (pathname === '/api/ai/chat' && method === 'POST') {
          const body = await readJsonBody(req);
          const reply = await backend.chatFinancial({
            message: body.message,
            geminiApiKey: body.geminiApiKey || process.env.GEMINI_API_KEY || '',
          });
          return sendJson(res, 200, { ok: true, ...reply });
        }

        // Security Audit Logs (Owner only - CPMK-IF4.1)
        if (pathname === '/api/security/audit-logs' && method === 'GET') {
          const auditLogs = await backend.getAuditLogs();
          return sendJson(res, 200, { ok: true, auditLogs });
        }

        // Reset Demo Data (Owner only)
        if (pathname === '/api/admin/reset-demo' && method === 'POST') {
          await backend.resetDemo();
          return sendJson(res, 200, { ok: true, message: 'Data demo berhasil direset.' });
        }

        return sendJson(res, 404, { ok: false, error: 'Endpoint API tidak ditemukan.' });
      }

      // Static PWA frontend files (dipakai saat lokal `npm start` atau Vercel dev)
      const safePath = pathname === '/' ? '/index.html' : pathname;
      const resolvedPath = path.normalize(path.join(PUBLIC_DIR, safePath));
      if (!resolvedPath.startsWith(PUBLIC_DIR)) {
        res.writeHead(403);
        return res.end('Forbidden');
      }

      if (fs.existsSync(resolvedPath) && fs.statSync(resolvedPath).isFile()) {
        const ext = path.extname(resolvedPath);
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'X-Content-Type-Options': 'nosniff',
        });
        return fs.createReadStream(resolvedPath).pipe(res);
      }

      // SPA fallback
      const indexFile = path.join(PUBLIC_DIR, 'index.html');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return fs.createReadStream(indexFile).pipe(res);
    } catch (err) {
      return sendJson(res, 400, {
        ok: false,
        error: err?.message || 'Terjadi kesalahan pada server.',
      });
    }
  };

  return { handler, backend };
}

export function createAppServer(options = {}) {
  const { handler, backend } = createAppHandler(options);
  const server = http.createServer(handler);
  return {
    server,
    backend,
    store: backend.store,
    auth: backend.auth,
  };
}

// Jalankan server langsung saat dipanggil via `node src/server.js`
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const PORT = Number(process.env.PORT) || 3000;
  const dbUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL || null;
  const dataFile = dbUrl ? null : path.join(__dirname, '..', 'data', 'db.json');
  const { server, backend } = createAppServer({ databaseUrl: dbUrl, filePath: dataFile });
  await backend.init();
  server.listen(PORT, () => {
    console.log(`UMKM Pintar berjalan di http://localhost:${PORT} (storage: ${backend.getStorageType()})`);
  });
}
