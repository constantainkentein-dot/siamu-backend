# DapurBijak (SIAMU) — Backend API

**Agen AI Operasional Menu, Stok FEFO, HPP Deterministik, dan Evaluasi Harian untuk Warung Makan Indonesia**

DapurBijak (`siamu-backend`) adalah layanan backend berbasis **NestJS 12**, **Mastra AI Agent Framework**, dan **PostgreSQL + Prisma 7** yang dirancang dengan prinsip **Human-in-the-Loop (HITL)** untuk membantu pemilik warung makan menyelamatkan bahan hampir kedaluwarsa, menghitung HPP/margin secara akurat tanpa halusinasi angka, dan mengeksekusi keputusan bisnis hanya setelah disetujui pemilik.

> **Catatan Data Simulasi:** Seluruh data warung, nama bahan, nomor kontak supplier, dan riwayat penjualan 14 hari pada akun demo adalah **data sintetis/simulasi** untuk keperluan evaluasi dan pengujian.

---

## 1. Fitur Utama

- **Alur Agen AI Interaktif Terpadu (Mastra + Tools Terstruktur)**
  - **Ronde 1 (Klarifikasi Pemilik):** Agen membaca stok FEFO & resep DB (`baca_batch_hampir_kedaluwarsa`, `baca_stok`, `baca_resep`, `baca_riwayat_penjualan`), melakukan riset web/foto makanan bila diperlukan (`riset_web`, `cari_gambar_makanan`), lalu mengajukan pertanyaan terstruktur warung (`tanya_pemilik_rencana`: menu, jumlah porsi, perkiraan modal/porsi, bahan utama, target margin) dan menjeda run (`menunggu_jawaban`).
  - **Ronde 2 (Perhitungan Deterministik & Eksekusi):** Setelah pemilik menjawab (`POST /api/v1/agent/run/:id/jawab`), agen menghitung HPP & margin melalui kalkulator murni TypeScript (`hitung_hpp_perencanaan`) — menolak keras pembuatan angka margin palsu jika data biaya tidak lengkap — menyusun draf resep & langkah masak (`buat_draf_resep`), serta menyiapkan draf menu/PO/harga.
- **Evaluasi Harian Adaptif & SSE Live Stream (`SRS-02`)**
  - Mesin evaluator murni tanpa dependensi LLM/DB (`BE-01` s.d. `BE-11`) untuk menganalisis *sell-through*, kecepatan habis, target porsi berikutnya, dan sinyal perubahan harga.
  - Kuesioner dinamis 7 tipe input (`PILIHAN_TUNGGAL`, `PILIHAN_GANDA`, `ANGKA`, `YA_TIDAK`, `WAKTU`, `SKALA`, `TEKS_PENDEK`) dengan validasi katalog server-side dan fallback deterministik.
  - Streaming real-time berbasis **Server-Sent Events (SSE)** (`GET /api/v1/agen/run/:id/events`) dengan tabel `run_event` dan dukungan replay `Last-Event-ID`.
- **3 Gerbang Human-in-the-Loop (HITL) Approval Center**
  - Klasifikasi risiko tool ketat (`R0` baca, `R1` draf, `R2` eksekusi berisiko tinggi): `kirim_pesanan_supplier`, `terapkan_harga_jual`, dan `publikasikan_menu` tidak pernah dieksekusi langsung oleh LLM melainkan masuk ke antrean **Approval Center** untuk disetujui, direvisi, atau ditolak pemilik.
- **Keamanan Agen, Multi-Provider Failover & Audit Hash-Chain**
  - Proteksi prompt injection (input/output processor + pembungkus `<untrusted_data>` + redaksi kredensial) dan SSRF guard untuk riset web & pencarian foto makanan.
  - Dukungan failover multi-provider bawaan Mastra (`ModelWithRetries[]`) via `BACKUP_LLM_*`, batas waktu tunggu `429` (`AGENT_MAX_RATE_LIMIT_WAIT_MS`), token budget guard, kill-switch, dan fallback deterministik agar tidak macet saat evaluasi.
  - Log audit *append-only* berantai hash SHA-256 (`GET /api/v1/audit/verify`).
- **Stok FEFO, Impor Nota OCR, & Reset Cepat Demo**
  - Manajemen batch stok FEFO, ekstraksi foto nota belanja (Vision OCR), manajemen peran pemilik & staf, serta endpoint `POST /api/v1/demo/reset` untuk mengembalikan data sintetis warung demo dalam `< 1 detik`.

---

## 2. Tech Stack

| Kategori | Teknologi | Versi |
| --- | --- | --- |
| Runtime & Package Manager | Bun / Node.js | Bun 1.2+ / Node.js 22+ |
| Web Framework | NestJS (`@nestjs/core`, `@nestjs/platform-express`) | `12.0.1` |
| API Documentation | OpenAPI / Swagger (`@nestjs/swagger`) | `12.1.3` |
| Agentic AI Framework | Mastra (`@mastra/core`, `@mastra/memory`, `@mastra/pg`, `@mastra/nestjs`) | `1.91.0` / `1.45.0` / `1.41.1` |
| Database & ORM | PostgreSQL + Prisma (`prisma`, `@prisma/client`, `@prisma/adapter-pg`) | PostgreSQL 16+ / Prisma `7.10.1` |
| Schema Validation | Zod | `4.6.7` |
| Authentication | Passport JWT (`@nestjs/jwt`, `passport-jwt`) + Scrypt password hashing | `12.0.5` |
| Testing | Vitest + Supertest | `4.1.2` / `7.0.0` |
| Language | TypeScript (strict ESM) | `6.0.2` |

---

## 3. Prasyarat Sistem

- **PostgreSQL 16+** berjalan lokal atau di cluster Kubernetes.
- **Bun 1.2+** (direkomendasikan) atau **Node.js 22+**.
- **API Key LLM (opsional untuk mode AI penuh):** Google AI Studio (`GOOGLE_GENERATIVE_AI_API_KEY`) dan/atau provider cadangan OpenAI-compatible (`BACKUP_LLM_BASE_URL` + `BACKUP_LLM_API_KEY`). Tanpa API key, seluruh kalkulasi bisnis, kuesioner, dan alur approval tetap berjalan dengan fallback deterministik.

---

## 4. Variabel Lingkungan (Environment Variables)

Salin `.env.example` menjadi `.env` dan sesuaikan nilainya:

| Variabel | Wajib | Default | Deskripsi |
| --- | --- | --- | --- |
| `DATABASE_URL` | Ya | — | Connection string PostgreSQL (`postgresql://user:pass@host:5432/siamu_db`) |
| `JWT_SECRET` | Ya | — | Secret minimal 32 karakter untuk signing JWT access token |
| `JWT_ACCESS_EXPIRES_IN` | Tidak | `15m` | Masa berlaku access token |
| `JWT_REFRESH_EXPIRES_DAYS` | Tidak | `7` | Masa berlaku refresh token (hari) |
| `CORS_ORIGIN` | Tidak | `http://localhost:5173` | Daftar origin frontend dipisah koma |
| `DOCS_PUBLIC` | Tidak | `false` | Set `true` agar `/docs` Swagger terbuka tanpa login (memudahkan penjurian) |
| `DOCS_USER` / `DOCS_PASSWORD` | Tidak | `siamu` / `...` | Kredensial halaman login `/docs` bila `DOCS_PUBLIC=false` |
| `UPLOAD_DIR` | Tidak | `./uploads` | Direktori penyimpanan lokal/PVC untuk foto nota & foto menu |
| `MASTRA_MEMORY_DRIVER` | Tidak | `pg` | Driver memori Mastra (`pg` untuk PostgreSQL, `memory` untuk pengujian) |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Tidak* | — | API key Google AI Studio (juga mendukung alias `GEMINI_API_KEY`) |
| `AGENT_MODEL` | Tidak | `google/gemini-3.5-flash-lite` | Model default untuk agen operasional & evaluasi |
| `AGENT_MODEL_CREATIVE` | Tidak | `google/gemini-3.5-flash` | Model untuk perencanaan menu, draf resep, dan langkah masak |
| `BACKUP_LLM_BASE_URL` | Tidak | — | URL provider cadangan OpenAI-compatible (mis. Groq / OpenRouter) untuk failover |
| `BACKUP_LLM_API_KEY` | Tidak | — | API key provider cadangan |
| `BACKUP_LLM_PROVIDER_ID` | Tidak | `backup` | Prefix ID provider cadangan (mis. `groq`, `openrouter`) |
| `BACKUP_LLM_MODEL` | Tidak | *(ikut `AGENT_MODEL`)* | ID model pada provider cadangan |
| `IMAGE_GEN_DRIVER` | Tidak | `web_search` | Sumber foto menu (`web_search` via Wikimedia/Wikipedia, atau `gemini`/`huggingface`) |
| `AGENT_MAX_RATE_LIMIT_WAIT_MS` | Tidak | `15000` | Batas tunggu maksimal (ms) saat `429` sebelum failover cepat ke backup/fallback |
| `AGENT_MAX_TOKENS_PER_RUN` | Tidak | `15000` | Batas anggaran token per eksekusi agen (Cost Guard) |
| `AGENT_KILL_SWITCH` | Tidak | `false` | Set `true` untuk memaksa seluruh agen memakai mode deterministik |
| `DEMO_MODE` | Tidak | `false` | Set `true` untuk respons replay deterministik saat demonstrasi |
| `DEMO_RESET_ENABLED` | Tidak | `true` | Mengaktifkan endpoint `POST /api/v1/demo/reset` khusus akun demo |

---

## 5. Memulai (Getting Started)

```bash
# 1. Clone repository & install dependencies
git clone https://github.com/constantainkentein-dot/siamu-backend.git
cd siamu-backend
bun install

# 2. Konfigurasi environment
cp .env.example .env
# Edit DATABASE_URL, JWT_SECRET, dan GOOGLE_GENERATIVE_AI_API_KEY di .env

# 3. Generate Prisma Client, jalankan migrasi, & isi data sintetis warung demo
bun run db:generate
bun run db:migrate:deploy
bun run db:reseed

# 4. Jalankan server development
bun run start:dev
```

Server berjalan pada `http://localhost:3000` dengan prefix REST API `/api/v1`, health check di `GET /api/v1/health`, dan dokumentasi OpenAPI/Swagger di `GET /docs`.

### Menjalankan Pengujian & Pemeriksaan Tipe

```bash
# Type-check produksi (TypeScript)
./node_modules/.bin/tsc -p tsconfig.build.json --noEmit

# Unit & integration test suite (Vitest)
bun run test
```

---

## 6. Contoh Penggunaan (Usage Example)

### 1) Login & Ambil Access Token

```bash
TOKEN=$(curl -s -X POST http://localhost:3000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"pemilik@siamu.id","password":"siamu!Database"}' \
  | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.tokens.accessToken);")
```

### 2) Jalankan Agen Perencana Menu Interaktif (Ronde 1 -> Ronde 2 -> Terapkan)

```bash
# Ronde 1: Agen mengecek stok FEFO & mengajukan pertanyaan terstruktur ke pemilik
curl -s -X POST http://localhost:3000/api/v1/agent/run \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: demo-run-1" \
  -d '{"prompt":"Bantu rencanakan menu harian prioritas bahan hampir kedaluwarsa dan hitung HPP akurat"}'

# Ronde 2: Pemilik mengirim jawaban (porsi, modal/porsi, bahan, target margin)
curl -s -X POST http://localhost:3000/api/v1/agent/run/<RUN_ID>/jawab \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"jawaban":{"FOKUS_MENU":"Ayam Geprek Sambal Rawit","TARGET_PORSI":25,"MODAL_PER_PORSI":9500,"TARGET_MARGIN":45}}'

# Terapkan hasil agen ke Menu Harian (otomatis terhubung ke modul Evaluasi Harian)
curl -s -X POST http://localhost:3000/api/v1/agent/run/<RUN_ID>/terapkan \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{}'
```

### 3) Evaluasi Harian Adaptif & Reset Cepat Data Demo

```bash
# Mulai evaluasi harian adaptif (terhubung ke SSE stream GET /api/v1/agen/run/:id/events)
curl -s -X POST http://localhost:3000/api/v1/evaluasi \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"catatanPemilik":"Ayam geprek cepat habis jam 1 siang, banyak pembeli tidak kebagian"}'

# Reset cepat data sintetis akun demo kembali ke kondisi awal (< 1 detik)
curl -s -X POST http://localhost:3000/api/v1/demo/reset \
  -H "Authorization: Bearer $TOKEN"
```

---

## 7. Kredensial Demo & Akses Dokumentasi

- **Akun Demo Pemilik Warung:**
  - **Email:** `pemilik@siamu.id`
  - **Password:** `siamu!Database`
  - **Peran:** `pemilik` (akses penuh: Dashboard, Agen AI, Evaluasi Harian, Approval Center, Kelola Staf, Audit Verify, dan Demo Reset)
- **Swagger / OpenAPI Docs:** `/docs` (terbuka langsung tanpa login saat `DOCS_PUBLIC=true`; apabila mode proteksi diaktifkan, gunakan `DOCS_USER` / `DOCS_PASSWORD` dari `.env`).
- **Health Check Publik:** `GET /api/v1/health` (menampilkan status PostgreSQL, `failoverConfigured`, `docsPublic`, dan `demoResetEnabled` tanpa membocorkan kredensial).

---

## 8. Lisensi & Atribusi (License & Acknowledgments)

- **Lisensi:** Proyek ini dirilis di bawah lisensi **[MIT](LICENSE)**.
- **Framework & Pustaka Open-Source:** Dibangun menggunakan NestJS (MIT), Mastra AI Framework (Apache-2.0), Prisma ORM (Apache-2.0), Zod (MIT), dan Vitest (MIT).
- **Atribusi Foto Referensi Makanan:** Fitur `cari_gambar_makanan` (`IMAGE_GEN_DRIVER=web_search`) mengambil foto referensi masakan nyata dari **Wikipedia Bahasa Indonesia** dan **Wikimedia Commons** dengan mencantumkan URL sumber & lisensi asli (CC BY-SA / Public Domain) pada setiap respons API.
- **Deklarasi Pengembangan:** Sebagian boilerplate, pengujian otomatis, dan dokumentasi teknis dibantu oleh asisten coding AI dengan seluruh arsitektur bisnis, validator deterministik, dan pengujian akhir diverifikasi oleh tim pengembang.
