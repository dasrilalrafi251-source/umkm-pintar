# UMKM Pintar — Proyek UAS Manajemen Proyek Perangkat Lunak (MPPL)

**Studi Kasus:** Kebocoran Keuangan & Stok di UMKM Kuliner (*Kedai Kopi & Nasi Nusantara*)  
**Solusi:** Web & Mobile PWA POS (Kasir) + Manajemen Stok Bahan Baku (BOM) + AI Prediksi Stok & Waste Alert + Chatbot Asisten Laporan Laba-Rugi  
**Metodologi:** Agile Scrum (4 Sprint / 12 Minggu)  
**Pemenuhan CPMK:**
- **CPMK-IF4.1:** Rekayasa perangkat lunak, manajemen risiko, autentikasi salted SHA-256, RBAC (*Owner* vs *Kasir*), sanitasi XSS, dan Audit Log keamanan.
- **CPMK-IF10.1:** Solusi berbasis AI (*Stock Forecasting + Waste Detection* & *Chatbot Asisten Laba-Rugi*) multi-platform (**Web & Mobile Progressive Web App / PWA**).

---

## Cara Menjalankan Aplikasi (Demo)

Gunakan **Node.js 20 atau lebih baru** dan npm.

```bash
npm install
npm start
```

Secara default, server lokal menyimpan data di `data/db.json`. Untuk memakai PostgreSQL, atur `DATABASE_URL` atau `POSTGRES_URL` di lingkungan proses sebelum menjalankan server. Gunakan database khusus pengujian saat mengembangkan aplikasi. Skema dan data demo dibuat otomatis pada koneksi pertama.

Versi demo tersedia di [UMKM Pintar](https://umkm-pintar-navy.vercel.app). Buka [health check](https://umkm-pintar-navy.vercel.app/api/health) untuk memeriksa status penyimpanan. Gunakan hanya data contoh selama akun demo masih aktif.

Lalu buka browser di:
- **URL Aplikasi:** `http://localhost:3000`
- **Akun Demo Owner (Akses Penuh):** `owner` / `owner123`
- **Akun Demo Kasir (Uji RBAC):** `kasir` / `kasir123`

> **Tips Demo Multi-Platform Mobile:** Buka DevTools Chrome (`F12`) → klik ikon *Toggle Device Toolbar* (`Ctrl+Shift+M`) → pilih tampilan HP Android/iPhone untuk memperlihatkan *Mobile Bottom Navigation* dan dukungan instalasi PWA!

---

## Hak akses berdasarkan akun

| Fitur | Owner | Kasir |
| --- | --- | --- |
| Halaman awal | Ringkasan usaha | Kasir POS |
| Ketersediaan menu, pembayaran dan cetak struk | Ya | Ya |
| Riwayat | Semua akun | Hingga 100 transaksi terbaru milik sendiri |
| Stok bahan, resep, HPP, laporan, AI, audit dan reset | Ya | Akses ditolak |

Untuk mencetak ulang struk kasir, buka **Riwayat Saya**, pilih **Lihat struk**, lalu **Cetak Struk**. Gunakan **Keluar** sebelum berganti akun.

Server menentukan akun dari sesi login dan membatasi data yang dikirim ke kasir. Di PostgreSQL, migrasi menambahkan `cashier_id`. Riwayat lama dengan nama yang tidak cocok atau ambigu hanya tersedia bagi owner.

## Cara Menjalankan Pengujian Otomatis (Unit, Integrasi, Sistem)

```bash
npm test
npm run test:pg
```

Suite pertama berisi 7 tes unit, 4 tes integrasi, dan 5 tes sistem serta kontrol akses. Suite kedua berisi 4 tes PostgreSQL dan Vercel dengan simulasi SQL. Untuk menguji database yang terpasang di Vercel, ikuti Bagian 7 di [runbook](AGENT_RUNBOOK.md). Uji transaksi akan mengubah stok dan laporan.

---

## Daftar File Kelengkapan Pengumpulan UAS (Leads)

Arsip kode sumber ini hanya mencakup aplikasi, konfigurasi, panduan, dan tes. Dokumen dan bahan presentasi pada butir 1–6 terpisah dari repositori ini.

1. **Proposal Bisnis Resmi (Microsoft Word / Google Docs):** `docs/01_PROPOSAL_BISNIS_PROJECT.docx` *(sumber: `docs/01_PROPOSAL_BISNIS_PROJECT.md`)*
2. **Laporan Akhir MPPL Lengkap (Microsoft Word / Google Docs):** `docs/02_LAPORAN_AKHIR_MPPL_LENGKAP.docx` *(sumber: `docs/02_LAPORAN_AKHIR_MPPL_LENGKAP.md`)*
3. **Skrip Video Presentasi (14 Menit) & Panduan Demo:** `docs/03_SKRIP_VIDEO_DAN_PANDUAN_DEMO.md`
4. **Dokumen Pengujian QA (Unit, Integrasi, Sistem, UAT):** `docs/04_DOKUMEN_PENGUJIAN_QA.md`
5. **Presentasi PowerPoint (.pptx siap edit & upload Leads):** `presentation/UMKM_Pintar_Presentasi_UAS.pptx`
6. **Presentasi Web Interaktif (Fullscreen / Export PDF):** `presentation/slide-presentasi.html`
7. **Source Code Aplikasi & Testing:** `src/` dan `tests/`
