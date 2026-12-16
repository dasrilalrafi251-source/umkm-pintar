# AGENT RUNBOOK — UMKM Pintar (Node.js + PWA + PostgreSQL + Vercel)

> **Tujuan Dokumen:** Panduan teknis lengkap dan mandiri (*self-contained*) agar **AI coding agent lain** (atau developer baru) dapat langsung memahami arsitektur, menginstal dependensi, menjalankan pengujian, mengoperasikan server lokal, dan melakukan *deployment* penuh ke **Vercel + PostgreSQL** tanpa menebak-nebak.

---

## 1. Identitas & Ringkasan Proyek

- **Nama Proyek:** UMKM Pintar (`umkm-pintar` v1.0.0)
- **Deskripsi:** Platform Web & Mobile PWA untuk manajemen operasional UMKM kuliner (*Kedai Kopi & Nasi Nusantara*) mencakup POS Kasir dengan pemotongan stok bahan baku otomatis berbasis resep (*Bill of Materials / BOM*), laporan Laba-Rugi + ekspor CSV, AI Stock Forecasting & Waste Alert, AI Chatbot Asisten Keuangan, serta autentikasi & Audit Log RBAC (`owner` vs `kasir`).
- **Runtime & Stack:**
  - **Node.js `>=20.0.0`** (`"type": "module"` — ES Modules)
  - **HTTP Server Native** (`node:http`) yang kompatibel sebagai server lokal sekaligus Vercel Serverless Function (`api/index.js`)
  - **Database Dual-Mode:**
    1. **PostgreSQL** (`pg ^8.23.1`) — aktif otomatis jika `DATABASE_URL` atau `POSTGRES_URL` disetel
    2. **JSON File (`data/db.json`)** — fallback lokal saat `DATABASE_URL`/`POSTGRES_URL` kosong
    3. **In-Memory Store** — dipakai khusus oleh *test suite* saat `createAppServer()` dipanggil tanpa argumen
  - **Frontend:** Vanilla HTML/CSS/JS + PWA (`src/public/manifest.json`, `src/public/sw.js`) menggunakan endpoint API relatif (`/api/...`)
  - **AI Chatbot:** Mode `gemini-live` (memanggil `gemini-2.5-flash` bila `GEMINI_API_KEY` diisi) dengan *fallback* otomatis ke `local-ai-engine` berbasis data aktual

---

## 2. Akun Demo & Peran (RBAC)

Data awal (*seed*) dibuat otomatis oleh `src/db/seedData.js`:

| Role | Username | Password | Hak Akses Utama |
|---|---|---|---|
| `owner` | `owner` | `owner123` | Akses penuh: POS Kasir, Restock Bahan, Catat Biaya Operasional, Laporan Laba-Rugi + Export CSV, AI Prediksi Stok, AI Chatbot, Security Audit Logs, Reset Demo |
| `kasir` | `kasir` | `kasir123` | POS, ketersediaan menu, pembayaran, riwayat akun sendiri dan cetak ulang struk. Akses bahan baku, keuangan, AI, audit dan reset ditolak (HTTP 403). |

> **Catatan Produksi:** Jika agent diminta mengubah kredensial demo menjadi akun produksi nyata, ubah fungsi `createSeedData()` di `src/db/seedData.js` **sebelum** inisialisasi database pertama kali, atau perbarui tabel `users` menggunakan hash SHA-256 bersalt (`crypto.createHash('sha256').update(\`${salt}:${password}\`).digest('hex')`).

---

## 3. Peta Arsitektur & File Penting

```text
umkm-pintar/
├── package.json                  # Scripts & dependensi (pg ^8.23.1, engines node >=20)
├── vercel.json                   # Konfigurasi static output (src/public) + rewrite /api/* -> api/index.js
├── .env.example                  # Template variabel environment
├── .gitignore                    # Mengabaikan node_modules/, data/, .env, .env.local, .vercel/
├── api/
│   └── index.js                  # Entrypoint Vercel Serverless (cache handler per warm instance)
├── src/
│   ├── server.js                 # Router HTTP/API + createAppHandler() + createAppServer()
│   ├── db/
│   │   ├── schema.sql            # DDL PostgreSQL (3 sequences + 10 tabel + indexes)
│   │   ├── postgresStore.js      # Adapter PostgreSQL (SSL auto, pg_advisory_xact_lock, FOR UPDATE atomik, persistent sessions)
│   │   ├── localAdapter.js       # Wrapper async untuk DataStore + AuthService (JSON / in-memory)
│   │   ├── store.js              # Engine JSON file / in-memory
│   │   └── seedData.js           # Data seed awal (bisnis, user, bahan, menu, transaksi, expense, audit)
│   ├── services/
│   │   ├── authService.js        # Salted SHA-256, token sesi, sanitizeText()
│   │   ├── posService.js         # Kalkulasi HPP BOM & validasi transaksi
│   │   ├── financeService.js     # Ringkasan Laba-Rugi & export CSV
│   │   ├── aiForecastService.js  # Prediksi kebutuhan stok & deteksi rawan basi (Waste Alert)
│   │   └── aiChatbotService.js   # Chatbot Gemini 2.5 Flash + Local AI Engine fallback
│   └── public/
│       ├── index.html            # SPA Shell
│       ├── styles.css            # Responsive Desktop + Mobile Bottom Nav
│       ├── app.js                # State & API client frontend (fetch relatif '/api/...')
│       ├── manifest.json         # Manifest PWA
│       ├── sw.js                 # Service Worker PWA
│       └── icon.svg              # Ikon aplikasi
└── tests/
    ├── unit.test.js              # Unit tests
    ├── integration.test.js       # Integration tests
    ├── system.test.js            # System & RBAC tests (memakai in-memory store)
    └── postgres-vercel.test.js   # Mock SQL tests untuk PostgresStore & api/index.js
```

---

## 4. Kontrak Variabel Environment

| Variabel | Wajib? | Default / Fallback | Keterangan |
|---|---|---|---|
| `DATABASE_URL` | Wajib untuk Postgres permanen | Jika kosong: `data/db.json` (lokal) atau `/tmp/umkm-pintar-vercel-demo.json` (Vercel) | Connection string PostgreSQL (Neon, Supabase, Vercel Postgres). Otomatis menggunakan SSL `{ rejectUnauthorized: false }` untuk host non-localhost. |
| `POSTGRES_URL` | Alternatif `DATABASE_URL` | Sama seperti `DATABASE_URL` | Dibaca otomatis bila `DATABASE_URL` tidak disetel (standar integrasi Vercel Postgres/Neon). |
| `GEMINI_API_KEY` | Opsional | Kosong (`local-ai-engine`) | Jika diisi, `/api/ai/chat` mencoba memanggil `gemini-2.5-flash` terlebih dahulu lalu fallback ke engine lokal bila gagal/timeout. |
| `PGSSLMODE` | Opsional | Auto-detect (`false` untuk localhost, SSL aktif untuk host remote) | Setel `PGSSLMODE=disable` bila Postgres remote/Docker lokal tidak memakai SSL. |
| `PORT` | Opsional (Lokal CLI) | `3000` | Port HTTP lokal saat menjalankan `npm start`. |

---

## 5. Instruksi Eksekusi Cepat untuk Agent

### Langkah 1 — Verifikasi Prasyarat & Instalasi
Pastikan Node.js versi `>= 20.0.0`, lalu instal dependensi (`pg`):

**Linux / macOS (Bash):**
```bash
node -v && npm install
```

**Windows PowerShell 5.1:**
```powershell
node -v; npm install
```

### Langkah 2 — Jalankan Seluruh Suite Pengujian (WAJIB LULUS SEBELUM DEPLOY)
**Bash:**
```bash
npm test && npm run test:pg
```
**PowerShell:**
```powershell
npm test; if ($LASTEXITCODE -eq 0) { npm run test:pg }
```

**Kriteria Lulus:**
- `npm test` → **16/16 PASS** (unit + integration + system & RBAC)
- `npm run test:pg` → **4/4 PASS** (filter ID akun dan `PG-01` sampai `PG-03`)

### Langkah 3 — Menjalankan Server Lokal

#### Opsi A: Mode Lokal Cepat (JSON File `data/db.json`)
```bash
npm start
```
Buka `http://localhost:3000`. Verifikasi `GET http://localhost:3000/api/health` mengembalikan `"storage": "json-file"`.

#### Opsi B: Mode Lokal Terhubung PostgreSQL (Neon / Supabase / Docker)
**Bash:**
```bash
export DATABASE_URL="postgresql://USER:PASSWORD@HOST/DATABASE?sslmode=require"
npm start
```
**PowerShell:**
```powershell
$env:DATABASE_URL="postgresql://USER:PASSWORD@HOST/DATABASE?sslmode=require"
npm start
```
Saat pertama kali dijalankan atau saat `GET /api/health` dipanggil:
1. Mengambil `pg_advisory_xact_lock(772026)` agar *cold-start* paralel aman dari *race condition*.
2. `PostgresStore.init()` mengeksekusi seluruh DDL di `src/db/schema.sql` (`CREATE SEQUENCE/TABLE/INDEX IF NOT EXISTS`).
3. Jika tabel `users` masih kosong (`COUNT(*) === 0`), otomatis mengisi seluruh data awal dari `createSeedData()`.

Verifikasi `GET http://localhost:3000/api/health` mengembalikan `"storage": "postgresql"`.

---

## 6. Prosedur Deployment ke Vercel + PostgreSQL

### Cara 1 — Menggunakan Vercel CLI (Disarankan untuk Agent)

1. **Login & Link Project:**
   ```bash
   npx vercel login
   npx vercel link --yes
   ```
2. **Siapkan Database PostgreSQL Cloud (pilih salah satu):**
   - **Vercel Storage / Marketplace (Neon atau Supabase):** Hubungkan database dari Vercel Dashboard agar `POSTGRES_URL` / `DATABASE_URL` otomatis disuntikkan ke project.
   - **Connection String Manual:** Buat project gratis di [Neon](https://neon.tech) atau Supabase, salin URI PostgreSQL (`?sslmode=require`), lalu simpan ke environment Vercel:
     ```bash
     npx vercel env add DATABASE_URL production
     npx vercel env add DATABASE_URL preview
     ```
   - *(Opsional)* Jika memakai Gemini API:
     ```bash
     npx vercel env add GEMINI_API_KEY production
     ```
3. **Deploy ke Preview / Production:**
   ```bash
   npx vercel --prod
   ```
4. **Pemicu Inisialisasi Skema & Auto-Seed Pertama:**
   Panggil endpoint health ke URL production Vercel Anda:
   ```bash
   curl -sS https://<DOMAIN-VERCEL-ANDA>/api/health
   ```
   Pastikan respons JSON berisi `"status":"ok"` dan `"storage":"postgresql"`.

### Bagaimana `vercel.json` Bekerja
- `outputDirectory`: `src/public` — aset statis PWA (`index.html`, `styles.css`, `app.js`, `manifest.json`, `sw.js`, `icon.svg`) disajikan langsung dari edge CDN Vercel dengan HTTPS aktif (sehingga fitur *Install PWA* langsung bekerja di HP Android/iOS melalui Wi-Fi maupun data seluler).
- `rewrites`: semua permintaan `/api/(.*)` diarahkan ke `/api/index?__vpath=/api/$1`, dan `src/server.js` memulihkan `pathname` dari parameter `__vpath`.
- `functions["api/index.js"].includeFiles`: `"src/**"` — memastikan `src/db/schema.sql`, layanan backend, dan modul helper ikut terbundel ke dalam fungsi serverless.

---

## 7. Checklist Smoke Test Pasca-Deploy (API Contract)

Agent verifikator dapat menjalankan rangkaian pengujian API berikut terhadap `<BASE_URL>` (`http://localhost:3000` atau `https://<domain>.vercel.app`):

1. **Health & Storage Mode:**
   - `GET /api/health` → HTTP `200`, JSON `ok` dengan `storage` bernilai `"postgresql"` (jika `DATABASE_URL`/`POSTGRES_URL` terpasang).
2. **Auth Owner:**
   - `POST /api/auth/login` body `{"username":"owner","password":"owner123"}` → HTTP `200`, mengembalikan `token` Bearer (disimpan persisten di tabel `sessions` pada mode PostgreSQL sehingga aman saat *serverless cold-start*).
3. **Alur POS & Pemotongan Stok Atomik:**
   - `GET /api/menu` (Header `Authorization: Bearer <TOKEN>`) → HTTP `200`.
   - `POST /api/transactions` → HTTP `201`, stok bahan pada `GET /api/ingredients` berkurang atomik sesuai BOM resep di dalam transaksi SQL (`BEGIN` + `FOR UPDATE` + `COMMIT`).
4. **Verifikasi RBAC Kasir:**
   - Login sebagai `kasir` / `kasir123`.
   - `GET /api/security/audit-logs` dengan token kasir → **wajib HTTP `403`**.
   - `POST /api/ingredients/restock` dengan token kasir → **wajib HTTP `403`**.
   - Pastikan `GET /api/menu` hanya mengembalikan identitas menu, kategori, ikon, harga jual, dan porsi tersedia.
   - Periksa `GET /api/transactions` dan struk penjualan. Kasir hanya melihat transaksi miliknya, tanpa HPP, laba, atau resep.
   - Akses kasir ke bahan baku, ringkasan dan ekspor keuangan, prediksi stok, serta chatbot wajib ditolak (HTTP 403).
   - Keluar dan masuk bergantian di satu perangkat. Pastikan data owner tidak muncul pada tampilan kasir.
5. **AI Forecast & Chatbot (token owner)**
   - `GET /api/ai/forecast?days=7` → HTTP `200`.
   - `POST /api/ai/chat` body `{"message":"Berapa laba bersih saat ini?"}` → HTTP `200`, mengembalikan ringkasan berbasis data aktual.
6. **PWA Assets:**
   - `GET /manifest.json` dan `GET /sw.js` → HTTP `200`.

---

## 8. Guardrails Penting untuk Agent Pengembang

Jika Anda sebagai AI agent diminta memodifikasi kode proyek ini, **PATUHI ATURAN BERIKUT**:

1. **Jangan merusak isolasi test `createAppServer()`:**
   `tests/system.test.js` memanggil `createAppServer()` **tanpa argumen** dan mengharapkan penyimpanan *in-memory* yang bersih per test. Jangan mengubah default `createAppServer()` agar membaca `process.env.DATABASE_URL` secara implisit. Pembacaan env hanya boleh dilakukan di CLI block `src/server.js` dan di `api/index.js`.
2. **Jangan hardcode URL `http://localhost:3000` di frontend:**
   `src/public/app.js` menggunakan URL relatif (`/api/...`) agar berjalan mulus di lokal maupun domain HTTPS Vercel tanpa masalah CORS.
3. **Waspadai Mode `/tmp` di Vercel tanpa `DATABASE_URL`:**
   Jika `api/index.js` dijalankan di Vercel tanpa `DATABASE_URL` / `POSTGRES_URL`, aplikasi otomatis jatuh ke `/tmp/umkm-pintar-vercel-demo.json`. Data di `/tmp` bersifat sementara (*ephemeral*) per container. Selalu pastikan `DATABASE_URL` terpasang untuk persistensi permanen.
4. **Jangan commit file sensitif atau runtime:**
   Pastikan `.env`, `.env.local`, `.vercel/`, `data/`, dan `node_modules/` tetap berada di `.gitignore` dan tidak pernah diprint log kredensialnya.
5. **Sinkronkan `src/db/localAdapter.js` dan `src/db/postgresStore.js`:**
   Setiap method baru yang dipanggil oleh `src/server.js` harus diimplementasikan dengan signature & struktur respons yang identik di kedua adapter tersebut.

---

## 9. Prompt Siap Pakai untuk Diberikan ke Agent Lain

Salin dan tempelkan instruksi di bawah ini jika ingin menugaskan agent baru pada repositori ini:

```text
Baca file `AGENT_RUNBOOK.md` di root proyek `umkm-pintar`.
Tugas kamu:
1. Jalankan instalasi dependensi (`npm install`) dan pastikan seluruh test (`npm test` dan `npm run test:pg`) lulus 100%.
2. [Pilih kebutuhan]:
   - Jalankan aplikasi secara lokal dengan PostgreSQL menggunakan DATABASE_URL yang aku berikan, lalu verifikasi `GET /api/health` mengembalikan `storage: "postgresql"`; ATAU
   - Bantu deploy aplikasi ini ke Vercel beserta PostgreSQL (Neon/Supabase) sesuai bagian 6 di `AGENT_RUNBOOK.md`, lalu jalankan Smoke Test pada bagian 7.
Patuhi seluruh Guardrails pada bagian 8.
```
