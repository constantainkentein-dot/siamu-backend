# Dokumentasi API Agen Menu & Stok (DapurBijak / Mastra)

Base URL lokal: `http://localhost:3000/api/v1`

Semua endpoint (kecuali `/auth/register`, `/auth/login`, `/auth/refresh`) membutuhkan header:
```http
Authorization: Bearer <accessToken>
```
Endpoint mutasi yang ditandai **Idempotent** wajib menyertakan header:
```http
Idempotency-Key: <unique-uuid-or-key>
```

---

## 1. Autentikasi & Persiapan Demo

### `POST /api/v1/auth/register` (atau `POST /api/v1/auth/login`)
User pertama yang mendaftar lewat `/auth/register` otomatis mendapat peran `pemilik`.

**Request:**
```json
{
  "nama": "Budi Pemilik Warung",
  "email": "pemilik@dapur.id",
  "password": "Password123!",
  "kontak": "081234567890"
}
```

**Response (`201 Created` / `200 OK`):**
```json
{
  "user": {
    "id": "uuid",
    "nama": "Budi Pemilik Warung",
    "email": "pemilik@dapur.id",
    "peran": "pemilik"
  },
  "tokens": {
    "accessToken": "eyJ...",
    "refreshToken": "...",
    "expiresIn": "15m"
  }
}
```

---

## 2. Endpoint Agen AI (Mastra)

### 2.1 Jalankan Agen Perencana Menu
`POST /api/v1/agent/run`  
**Role:** `pemilik` | **Idempotent:** Ya (`Idempotency-Key`)

Memulai run agen Mastra (`menuPlannerAgent` + `menuPlanningWorkflow`).
- Mode `llm`: agen LLM memanggil tool `R0` (stok, kedaluwarsa, resep, HPP, kelayakan) dan `R1` (draf rencana, draf pesanan, draf teks), lalu mengajukan aksi `R2` ke Approval Center. Jika LLM error/timeout dan `fallbackOnLlmError: true`, sistem otomatis memakai mode `aturan` (deterministik).
- Mode `aturan`: menjalankan perencana berbasis aturan FEFO & margin secara deterministik tanpa LLM.

**Request Body:**
```json
{
  "tanggal": "2026-12-21",
  "tujuan": "Susun menu besok dengan memprioritaskan bahan hampir kedaluwarsa",
  "targetPorsi": 20,
  "catatan": "Tanpa seafood",
  "mode": "llm",
  "modeDemo": true,
  "fallbackOnLlmError": true,
  "async": false
}
```

**Response (`201 Created`):**
```json
{
  "runId": "uuid",
  "status": "menunggu_approval",
  "usedFallback": false,
  "ringkasan": "Ringkasan rencana menu, nilai bahan terselamatkan, dan daftar approval...",
  "menuHarianIds": ["uuid"],
  "pesananIds": ["uuid"],
  "hargaRequestIds": ["uuid"],
  "kontenIds": ["uuid"],
  "approvalIds": ["uuid"],
  "toolCallsCount": 9,
  "rateLimitWaitCount": 1,
  "totalRateLimitWaitMs": 62000,
  "numberValidationPassed": true,
  "errorMessage": null,
  "mulai": "2026-12-21T...",
  "toolCalls": [
    {
      "id": "uuid",
      "runId": "uuid",
      "namaTool": "baca_batch_hampir_kedaluwarsa",
      "input": {},
      "output": {},
      "status": "sukses",
      "durasiMs": 12,
      "dibuatPada": "2026-12-21T..."
    }
  ]
}
```
> Jika `async: true`, respons langsung kembali dengan `{ "runId": "...", "status": "berjalan" }` dan progres dapat dipantau lewat `GET /api/v1/agent/run/:id`.

---

### 2.2 Daftar Riwayat Run Agen
`GET /api/v1/agent/run?limit=30`  
**Role:** `pemilik`

### 2.3 Detail Run & Jejak Langkah Tool
`GET /api/v1/agent/run/:id`  
**Role:** `pemilik`

Mengembalikan metadata run beserta seluruh `toolCalls` (`namaTool`, `input`, `output`, `status`, `durasiMs`).

### 2.4 Batalkan Run yang Sedang Berjalan
`POST /api/v1/agent/run/:id/batal`  
**Role:** `pemilik` | **Idempotent:** Ya

Menghentikan sinyal abort run aktif dan mengubah status run menjadi `dibatalkan`.

---

### 2.5 Ekstraksi Teks Nota (Untrusted Data -> Draf Impor)
`POST /api/v1/agent/nota/ekstrak`  
**Role:** `pemilik`, `staf` | **Idempotent:** Ya

Memproses teks OCR/nota sebagai data tidak tepercaya (`<untrusted_data>`), memblokir pola prompt injection, dan menyimpannya sebagai `ImporStok` berstatus `menunggu_konfirmasi` (stok belum berubah sebelum dikonfirmasi lewat `POST /api/v1/impor-stok/:id/konfirmasi`).

**Request Body:**
```json
{
  "rawText": "Ayam Fillet 3 kg 114000\nCabai Rawit 0.5 kg 30000",
  "nomorNota": "NOTA-001",
  "tglNota": "2026-12-21"
}
```

---

### 2.6 Eksekutor Tunggal Aksi Approval (R2)
`POST /api/v1/agent/approval/:id/eksekusi`  
**Role:** `pemilik` | **Idempotent:** Ya

Menjalankan aksi `R2` (`kirim_pesanan`, `ubah_harga`, atau `publikasi_menu`) **hanya jika** approval sudah diputuskan `disetujui` oleh `pemilik`, belum kedaluwarsa, belum pernah dieksekusi, dan `payloadHash` masih cocok.

---

## 3. Alur HITL Approval Center

1. **Lihat antrean approval menunggu:**
   `GET /api/v1/approval?status=menunggu` (Role: `pemilik`, `agen`)
2. **Putuskan approval (`setujui` / `tolak` / `revisi`):**
   `POST /api/v1/approval/:id/putusan` (Role: `pemilik`, wajib `Idempotency-Key`)
   ```json
   {
     "putusan": "setujui",
     "catatan": "Oke lanjut pesan ke supplier"
   }
   ```
3. **Eksekusi aksi setelah disetujui:**
   `POST /api/v1/agent/approval/:id/eksekusi` (Role: `pemilik`, wajib `Idempotency-Key`)
