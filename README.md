# Siamu Backend — Menu & Stock Agent API

Backend NestJS + PostgreSQL (Prisma 7) untuk **Agen Menu dan Stok Warung Makan** (Stok FEFO, HPP & Margin, Rekomendasi Menu Harian, Restock & Perbandingan Supplier, Pesanan, Konten Menu, dan HITL Approval).

## 1. Menjalankan Database & Server

```bash
# 1. Jalankan PostgreSQL container
docker compose up -d --wait

# 2. Jalankan migrasi & seed data awal
bun run db:migrate:deploy
bun run db:seed

# 3. Jalankan server development
bun run start:dev
```

Server berjalan di `http://localhost:3000` dengan prefix API `/api/v1`.

## 2. Dokumentasi API Interaktif (Swagger)

Buka browser ke:
- **URL:** `http://localhost:3000/docs`
- **Username:** `siamu`
- **Password:** `siamu!Database` (diatur lewat `DOCS_USER` & `DOCS_PASSWORD` di `.env`)

## 3. Akun Test (Hasil Seed)

| Peran | Email | Password |
| --- | --- | --- |
| `pemilik` (Owner — semua akses + approve) | `pemilik@siamu.id` | `siamu!Database` |
| `staf` (Staff — input & koreksi stok) | `staf@siamu.id` | `siamu!Database` |

## 4. Cara Test API

### A. Lewat Swagger UI (`http://localhost:3000/docs`)
1. Buka `http://localhost:3000/docs` dan login Basic Auth (`siamu` / `siamu!Database`).
2. Panggil `POST /api/v1/auth/login` dengan:
   ```json
   {
     "email": "pemilik@siamu.id",
     "password": "siamu!Database"
   }
   ```
3. Salin `tokens.accessToken` dari response.
4. Klik tombol **Authorize** di kanan atas Swagger UI, masukkan `accessToken`, lalu klik **Authorize**.
5. Sekarang semua endpoint `/api/v1/*` bisa langsung dicoba dari Swagger UI.
   - Catatan: endpoint `POST` yang membuat/mengeksekusi data memerlukan header `Idempotency-Key` (isi string unik bebas, mis. UUID atau `test-1`).
   - Endpoint `PATCH` yang mengubah resource memerlukan header `If-Match` berisi nomor `version` (mis. `1`).

### B. Lewat Unit Test Otomatis

```bash
bun run test
```
