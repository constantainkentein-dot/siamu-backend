# PRD — Frontend Integration & API Contract (`siamu-backend`)

**Product:** Siamu — Agen Menu dan Stok Warung Makan  
**Backend Base URL:** `http://localhost:3000/api/v1`  
**Health Check:** `GET http://localhost:3000/` (Public)  
**Interactive Swagger Docs:** `http://localhost:3000/docs` (Login: `siamu` / `siamu!Database`)

---

## 1. Product Overview & User Personas

Siamu helps Indonesian warung makan (restaurant/food stall) owners manage perishable inventory using **FEFO** (First-Expired, First-Out), generate daily menus that rescue expiring ingredients, compute deterministic **HPP & margin**, compare supplier prices, draft purchase orders, generate WhatsApp/Instagram Story menu copy, and enforce **Human-in-the-Loop (HITL)** owner approval before any money-spending, price-changing, or public-facing action is executed.

### Roles & Permissions

| Role | Description | Key Capabilities |
| --- | --- | --- |
| `pemilik` (Owner) | Decision maker | Full access: master data, settings, AI agent runs, stock, and **sole role allowed to approve/reject HITL actions** |
| `staf` (Kitchen/Warehouse Staff) | Daily operations | Read stock/menus/suppliers, upload & confirm stock imports, post stock mutations/disposals, record daily menu sales (`realisasi`) |
| `agen` (Service Account) | AI Agent | Read & calculate, create drafts, request approvals — **never** allowed to approve HITL actions or edit master data |

### Seeded Demo Accounts (`bun run db:seed:demo`)

- **Owner (`pemilik`):** `pemilik@siamu.id` / `siamu!Database`
- **Staff (`staf`):** `staf@siamu.id` / `siamu!Database`

---

## 2. Global Frontend Integration Rules

### 2.1 Authentication (JWT + Refresh Token Rotation)
- Include `Authorization: Bearer <accessToken>` on all protected requests.
- `accessToken` expires in `15m`; `refreshToken` expires in `7d`.
- When any endpoint returns `401 UNAUTHORIZED`, call `POST /api/v1/auth/refresh` with `{ "refreshToken": "..." }` once, store the new `{ accessToken, refreshToken }`, and retry the failed request. If refresh fails, redirect to Login.

### 2.2 Required Request Headers
- **`Idempotency-Key`**: Required on mutating `POST` endpoints (creating imports, confirming stock, calculating/saving, creating drafts, requesting/deciding approvals, running agent). Generate a unique UUID per user action (e.g. `crypto.randomUUID()`). Reusing the same key with the same body replays the original response; reusing it with a different body returns `409 IDEMPOTENCY_CONFLICT`.
- **`If-Match`**: Required on `PATCH` endpoints for mutable resources (`bahan`, `menu`, `supplier`, `menu-harian/:id/item`, `pesanan/:id`). Pass the resource's current `version` integer (e.g. `"1"`). Mismatch returns `412 VERSION_CONFLICT` — prompt user to refresh data.

### 2.3 Standard Error Shape
All errors return:
```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable Indonesian message",
    "details": {},
    "request_id": "uuid"
  }
}
```

| HTTP | Code | Frontend Handling |
| --- | --- | --- |
| 401 | `UNAUTHORIZED` | Refresh token or redirect to `/login` |
| 403 | `FORBIDDEN_ROLE` | Show permission denied banner |
| 403 | `APPROVAL_REQUIRED` | Action not yet approved by owner |
| 409 | `DUPLICATE_SUSPECTED` | Show confirmation modal asking user to confirm with `overrideDuplicate: true` |
| 409 | `INSUFFICIENT_STOCK` | Display `details.shortfalls` per ingredient |
| 409 | `MENU_DATE_EXISTS` | Redirect to or open existing `menu_harian` for that date |
| 409 | `APPROVAL_EXPIRED` / `APPROVAL_HASH_MISMATCH` | Inform user approval was invalidated/expired and target returned to `draft` |
| 409 | `STATE_CONFLICT` / `IDEMPOTENCY_CONFLICT` | Refresh current resource state |
| 412 | `VERSION_CONFLICT` | Refresh resource and ask user to reapply edits |
| 422 | `VALIDATION_FAILED` / `UNIT_UNKNOWN` / `INGREDIENT_UNMATCHED` / `EXPIRY_IN_PAST` / `COST_INCOMPLETE` / `MIN_ORDER_NOT_MET` | Highlight invalid field/row from `details` |

### 2.4 Data Formatting
- **Dates:** `YYYY-MM-DD` (business timezone: `Asia/Jakarta`, UTC+7).
- **Money:** Integer Rupiah (format as `Rp 15.000` in UI).
- **Base Units:** `gram`, `ml`, `pcs`.

---

## 3. Core Frontend Pages & API Endpoints

### 3.1 Auth & User Management
- `POST /auth/login` *(Public)* — `{ email, password }` → `{ user, tokens: { accessToken, refreshToken, expiresIn } }`
- `POST /auth/register` *(Public)* — `{ nama, email, password, kontak? }` (first user becomes `pemilik`, subsequent become `staf`)
- `POST /auth/refresh` *(Public)* — `{ refreshToken }` → rotated `{ user, tokens }`
- `POST /auth/logout` — `{ refreshToken?, all? }`
- `GET /auth/me` — current user profile
- `POST /auth/users` *(`pemilik`)* — `{ nama, email, password, peran: 'pemilik' | 'staf', kontak? }`
- `PATCH /auth/users/:id/status` *(`pemilik`)* — `{ aktif: boolean }`

### 3.2 Dashboard (`/`)
- `GET /dashboard?tanggal=YYYY-MM-DD`
  - Returns:
    - `stok`: `{ totalBahanAktif, totalBatchAktif, expiringBatchCount, expiringValueRp, expiringBatches[] }`
    - `menuHariIni`: active daily menu + items (`menuId`, `nama`, `hargaJual`, `targetPorsi`, `skor`)
    - `approval`: `{ menungguCount, menungguList[] }`
    - `pesanan`: counts by status (`draft`, `menunggu_approval`, `disetujui`, `terkirim`)
    - `totalEstimasiLimbahDihindariRp`
    - `recentAgentRuns[]`

### 3.3 Stock Ingestion & Inventory (`/stok`, `/impor-stok`)
**UX Flow:** Upload/input → Staging table (review flags & OCR confidence) → Edit row if needed → Confirm (`batch_stok` + `mutasi_stok` created atomically).
- `POST /agent/nota/upload` *(`pemilik`, `staf`, `Idempotency-Key`)* — `multipart/form-data` (`file`: JPG/PNG/WebP ≤ 10 MB, `nomorNota?`, `tglNota?`, `supplierId?`, `rawText?`)
- `POST /agent/nota/ekstrak` *(`pemilik`, `staf`, `Idempotency-Key`)* — `{ rawText, nomorNota?, tglNota?, supplierId? }`
- `POST /impor-stok` *(`Idempotency-Key`)* — `{ tipe: 'manual' | 'csv' | 'foto_nota', csvText?, rows?, nomorNota?, supplierId?, totalNota?, tglNota? }`
- `GET /impor-stok/:id` — returns staged `rows[]` with `flags[]` (`UNIT_UNKNOWN`, `INGREDIENT_UNMATCHED`, `EXPIRY_IN_PAST`, `EXPIRY_REQUIRED`), `perluCek` (confidence < 0.8), `accepted`, and `duplicateSuspected`
- `PATCH /impor-stok/:id/baris/:rowId` *(`pemilik`, `staf`)* — fix `bahanId`, `qty`, `satuan`, `hargaTotal`, `tglKedaluwarsa`, `accepted`
- `POST /impor-stok/:id/konfirmasi` *(`pemilik`, `staf`, `Idempotency-Key`)* — `{ overrideDuplicate?: boolean }`
- `POST /impor-stok/:id/tolak` *(`pemilik`, `staf`, `Idempotency-Key`)*
- `GET /stok?tanggal=YYYY-MM-DD` — stock summary per ingredient
- `GET /stok/batch?kedaluwarsa_dalam_hari=3` — active batches ordered by FEFO
- `POST /stok/mutasi` *(`pemilik`, `staf`, `Idempotency-Key`)* — `{ batchId, tipe: 'pakai' | 'buang' | 'koreksi', qty, alasan? }` (`koreksi` requires `alasan`; returns `ownerAlert: true` if value > Rp 100,000)
- `POST /stok/kedaluwarsa/buang` *(`pemilik`, `staf`, `Idempotency-Key`)* — `{ batchIds: string[], alasan? }`

### 3.4 AI Menu & Stock Agent (`/agent`)
**UX Flow:** Owner triggers a run (LLM or deterministic rule mode) → poll/display `toolCalls` & `ringkasan` → review generated drafts & pending approvals in Approval Center.
- `POST /agent/run` *(`pemilik`, `Idempotency-Key`)* — `{ tanggal, tujuan, targetPorsi, catatan?, mode: 'llm' | 'aturan', modeDemo?, fallbackOnLlmError?, async? }`
- `GET /agent/run?limit=30` *(`pemilik`)* — list runs
- `GET /agent/run/:id` *(`pemilik`)* — run details + `toolCalls[]`
- `POST /agent/run/:id/batal` *(`pemilik`, `Idempotency-Key`)* — cancel running agent

### 3.5 Daily Menu & Sales Realization (`/menu-harian`)
- `POST /menu-harian/saran` — `{ tanggal?, jumlahItem?, ambangHari? }` (read-only simulation, returns ranked candidates + `estimasiLimbahDihindariRp`)
- `POST /menu-harian` *(`pemilik`, `agen`, `Idempotency-Key`)* — `{ tanggal?, alasanStrategi?, items?: [{ menuId, targetPorsi }] }`
- `PATCH /menu-harian/:id/item` *(`pemilik`, `agen`, `If-Match`)* — `{ items: [{ menuId, targetPorsi }] }`
- `POST /menu-harian/:id/realisasi` *(`pemilik`, `staf`, `Idempotency-Key`)* — `{ items: [{ menuId, porsiTerjual }], allowPartial? }` (deducts stock in FEFO order)

### 3.6 HPP, Margin & Price Change Requests (`/hpp`, `/permintaan-ubah-harga`)
- `POST /hpp/hitung` *(`Idempotency-Key`)* — `{ menuIds: string[], metode?: 'FEFO_BATCH' | 'WEIGHTED_AVG' | 'LAST_PURCHASE', allowIncomplete?, persistSnapshot? }`
- `GET /hpp/snapshot?menuId=...&limit=50`
- `POST /permintaan-ubah-harga` *(`pemilik`, `agen`, `Idempotency-Key`)* — `{ menuId, hargaBaru, alasan?, overrideBatas? }`
- `POST /permintaan-ubah-harga/:id/ajukan-approval` *(`Idempotency-Key`)*
- `POST /permintaan-ubah-harga/:id/terapkan` *(`Idempotency-Key`)* *(requires approved HITL)*

### 3.7 Restock & Purchase Orders (`/restock`, `/pesanan`)
- `POST /restock/hitung` *(`Idempotency-Key`)* — `{ menuHarianId, tglDibutuhkan? }` → returns `shortages[]` & `options[]` (`CHEAPEST_PER_ITEM`, `SINGLE_SUPPLIER`, `isLate`, `minOrderNotMet`, `recommended`)
- `GET /restock/:menuHarianId/opsi`
- `POST /pesanan/draft` *(`pemilik`, `agen`, `Idempotency-Key`)* — `{ supplierId, usulanRestockId?, items: [{ bahanId, qty, satuan, hargaSatuan }] }`
- `PATCH /pesanan/:id` *(`pemilik`, `agen`, `If-Match`)* — edit items (invalidates open approval if already requested/approved)
- `POST /pesanan/:id/ajukan-approval` *(`Idempotency-Key`)* — `{ overrideMinOrder?: boolean }`
- `POST /pesanan/:id/kirim` *(`Idempotency-Key`)* *(requires approved HITL)*
- `POST /pesanan/:id/penerimaan` *(`pemilik`, `staf`, `Idempotency-Key`)* — `{ nomorNota?, items? }` → creates prefilled `impor_stok`
- `POST /pesanan/:id/batal` *(`pemilik`, `Idempotency-Key`)*

### 3.8 Menu Content (`/konten-menu`)
- `POST /konten-menu` *(`pemilik`, `agen`, `Idempotency-Key`)* — `{ menuHarianId, kanal: 'wa' | 'story', gaya, teks }` (returns `validationErrors[]` if prices/menu names/claims invalid)
- `POST /konten-menu/:id/ajukan-approval` *(`Idempotency-Key`)* *(blocked if `validationErrors` present)*
- `POST /konten-menu/:id/publikasi` *(`Idempotency-Key`)* *(requires approved HITL; returns `teksSiapSalin` for manual copy)*
- `POST /konten-menu/:id/tandai-terbit` *(`pemilik`, `Idempotency-Key`)* — owner confirms posted

### 3.9 Approval Center (`/approval`) — Owner-Only Decision Gate
- `GET /approval?status=menunggu` *(`pemilik`, `agen`)*
- `POST /approval/:id/putusan` *(`pemilik` ONLY, `Idempotency-Key`)* — `{ putusan: 'setujui' | 'tolak' | 'revisi', catatan? }`
- `POST /agent/approval/:id/eksekusi` *(`pemilik` ONLY, `Idempotency-Key`)* — single controlled executor for `kirim_pesanan`, `ubah_harga`, or `publikasi_menu` after approval.

### 3.10 Master Data, Settings & Audit
- **Bahan:** `GET /bahan`, `POST /bahan` *(`pemilik`, `Idempotency-Key`)*, `PATCH /bahan/:id` *(`pemilik`, `If-Match`)*, `POST /bahan/:id/alias`, `POST /bahan/:id/konversi`
- **Menu & Resep:** `GET /menu`, `POST /menu` *(`pemilik`, `Idempotency-Key`)*, `PATCH /menu/:id` *(`pemilik`, `If-Match`)*, `POST /menu/:id/resep`, `PATCH /menu/:id/resep`
- **Supplier:** `GET /supplier`, `POST /supplier` *(`pemilik`, `Idempotency-Key`)*, `PATCH /supplier/:id` *(`pemilik`, `If-Match`)*, `POST /supplier/:id/harga`
- **Pengaturan:** `GET /pengaturan`, `PATCH /pengaturan` *(`pemilik`)*
- **Audit Trail:** `GET /audit?limit=50&cursor=...&aksi=...&entitas=...` *(`pemilik`)*, `GET /audit/verify` *(`pemilik`)*

---

## 4. API Consuming Guide (TypeScript / Frontend Client)

### 4.1 Recommended API Client (`apiClient.ts`)
Use a centralized fetch wrapper that automatically:
1. Attaches `Authorization: Bearer <accessToken>`
2. Attaches `Idempotency-Key: crypto.randomUUID()` on `POST` requests (unless already provided)
3. Refreshes the token once on `401 UNAUTHORIZED` and retries the original request
4. Throws a typed `ApiError` matching `{ error: { code, message, details, request_id } }`

```ts
const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000/api/v1';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details: unknown = null,
    public readonly requestId?: string,
  ) {
    super(message);
  }
}

let refreshPromise: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  const refreshToken = localStorage.getItem('refreshToken');
  if (!refreshToken) return null;

  const res = await fetch(`${API_BASE}/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken }),
  });
  if (!res.ok) {
    localStorage.removeItem('accessToken');
    localStorage.removeItem('refreshToken');
    return null;
  }

  const data = await res.json();
  localStorage.setItem('accessToken', data.tokens.accessToken);
  localStorage.setItem('refreshToken', data.tokens.refreshToken);
  return data.tokens.accessToken;
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { ifMatchVersion?: number; idempotencyKey?: string } = {},
  retry = true,
): Promise<T> {
  const headers = new Headers(options.headers);
  const token = localStorage.getItem('accessToken');

  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const isFormData = options.body instanceof FormData;
  if (!isFormData && options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (options.method === 'POST' && !headers.has('Idempotency-Key')) {
    headers.set('Idempotency-Key', options.idempotencyKey ?? crypto.randomUUID());
  }

  if (options.ifMatchVersion !== undefined) {
    headers.set('If-Match', String(options.ifMatchVersion));
  }

  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });

  if (res.status === 401 && retry && !path.startsWith('/auth/')) {
    refreshPromise ??= refreshAccessToken().finally(() => {
      refreshPromise = null;
    });
    const newToken = await refreshPromise;
    if (newToken) {
      return apiFetch<T>(path, options, false);
    }
  }

  if (!res.ok) {
    const body = await res.json().catch(() => null);
    const err = body?.error;
    throw new ApiError(
      res.status,
      err?.code ?? 'UNKNOWN_ERROR',
      err?.message ?? res.statusText,
      err?.details ?? null,
      err?.request_id,
    );
  }

  return res.json() as Promise<T>;
}
```

### 4.2 Common Usage Examples

#### Login & Load Dashboard
```ts
const auth = await apiFetch<{ user: User; tokens: Tokens }>('/auth/login', {
  method: 'POST',
  body: JSON.stringify({
    email: 'pemilik@siamu.id',
    password: 'siamu!Database',
  }),
});
localStorage.setItem('accessToken', auth.tokens.accessToken);
localStorage.setItem('refreshToken', auth.tokens.refreshToken);

const dashboard = await apiFetch('/dashboard');
```

#### Upload Receipt Photo (`multipart/form-data`) & Confirm Import
```ts
// 1. Upload receipt image (do NOT set Content-Type manually; browser sets boundary)
const form = new FormData();
form.append('file', fileInput.files[0]);
form.append('nomorNota', 'NOTA-2026-001');

const staged = await apiFetch<{ id: string; rows: StagedRow[]; duplicateSuspected: boolean }>(
  '/agent/nota/upload',
  { method: 'POST', body: form },
);

// 2. Fix a row if flagged (e.g., UNIT_UNKNOWN or perluCek)
await apiFetch(`/impor-stok/${staged.id}/baris/${staged.rows[0].rowId}`, {
  method: 'PATCH',
  body: JSON.stringify({ accepted: true, tglKedaluwarsa: '2026-12-25' }),
});

// 3. Confirm into stock batches
await apiFetch(`/impor-stok/${staged.id}/konfirmasi`, {
  method: 'POST',
  body: JSON.stringify({ overrideDuplicate: staged.duplicateSuspected }),
});
```

#### Optimistic Concurrency (`If-Match`) on `PATCH`
```ts
// Always pass the current `version` from the fetched resource
await apiFetch(`/menu/${menu.id}`, {
  method: 'PATCH',
  ifMatchVersion: menu.version,
  body: JSON.stringify({ hargaJual: 18000 }),
});
```

#### Run AI Agent & Approve + Execute an R2 Action
```ts
// 1. Run Mastra Agent planner
const run = await apiFetch<{ approvalIds: string[]; ringkasan: string }>('/agent/run', {
  method: 'POST',
  body: JSON.stringify({
    tanggal: '2026-12-22',
    tujuan: 'Susun menu besok prioritas bahan hampir kedaluwarsa',
    targetPorsi: 20,
    mode: 'llm',
    fallbackOnLlmError: true,
  }),
});

// 2. Owner approves an item in Approval Center
const approvalId = run.approvalIds[0];
await apiFetch(`/approval/${approvalId}/putusan`, {
  method: 'POST',
  body: JSON.stringify({ putusan: 'setujui', catatan: 'OK lanjutkan' }),
});

// 3. Owner executes the approved R2 action
await apiFetch(`/agent/approval/${approvalId}/eksekusi`, {
  method: 'POST',
  body: JSON.stringify({}),
});
```

