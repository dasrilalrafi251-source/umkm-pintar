/**
 * Vercel Serverless Function Entrypoint untuk seluruh endpoint `/api/*`.
 * Menggunakan PostgreSQL (DATABASE_URL / POSTGRES_URL) bila tersedia,
 * atau fallback otomatis ke JSON `/tmp` bila env belum disetel.
 */
import os from 'node:os';
import path from 'node:path';
import { createAppHandler } from '../src/server.js';

let cachedHandler = null;

function getHandler() {
  if (cachedHandler) return cachedHandler;
  const databaseUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL || null;
  const tmpFile = databaseUrl ? null : path.join(os.tmpdir(), 'umkm-pintar-vercel-demo.json');
  const { handler } = createAppHandler({
    databaseUrl,
    filePath: tmpFile,
  });
  cachedHandler = handler;
  return cachedHandler;
}

export default async function vercelHandler(req, res) {
  const handler = getHandler();
  return handler(req, res);
}
