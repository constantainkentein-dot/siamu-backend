# Panduan Deploy Publik & Reliabilitas Demo (s/d 19 Jan 23:59 WIB)

Dokumen ini merangkum konfigurasi akses publik HTTPS, pemeriksaan SSE anti-buffering, backup database, dan rencana cadangan (*fallback*) untuk penilaian juri hingga **19 Januari 23:59 WIB**.

---

## 1. Ingress Publik HTTPS (Vostro / Server Lokal)

Server privat Tailscale tidak bisa diakses juri secara langsung. Gunakan salah satu:

### Opsi A — Cloudflare Named Tunnel (Direkomendasikan)
```bash
cloudflared tunnel login
cloudflared tunnel create siamu-api
cloudflared tunnel route dns siamu-api api.domain-kamu.com
cloudflared tunnel --url http://127.0.0.1:3000 run siamu-api
```
*(Untuk `systemd` service agar otomatis hidup saat reboot, pasang `cloudflared service install`.)*

### Opsi B — Tailscale Funnel (Alternatif Cepat)
```bash
sudo tailscale funnel --bg 3000
```

---

## 2. Verifikasi SSE Tidak Ter-Buffer

Endpoint stream `GET /api/v1/agen/run/:id/events` mengirim header `X-Accel-Buffering: no` dan `Cache-Control: no-cache, no-transform`, serta ping setiap 15 detik. Pastikan proxy/tunnel meneruskan chunk seketika:

```bash
curl -i -N \
  -H "Authorization: Bearer <ACCESS_TOKEN>" \
  "https://<PUBLIC_HOST>/api/v1/agen/run/<RUN_ID>/events"
```
Cek:
1. Header response memuat `content-type: text/event-stream; charset=utf-8` dan `x-accel-buffering: no`.
2. Event `id: 1`, `event: run.mulai`, dst. muncul langsung tanpa menunggu koneksi ditutup.
3. Reconnect dengan `-H "Last-Event-ID: 1"` hanya memutar ulang event setelah nomor urut `1`.

---

## 3. Health Check, Auto-Restart & Backup Database

- **Health check endpoint:** `GET /api/v1/health` (publik, memverifikasi `SELECT 1` pada PostgreSQL dan menampilkan flag `demoMode` / `killSwitch`).
- **Auto-restart:** Pada Docker Compose / systemd gunakan `restart: unless-stopped` (atau Kubernetes `RestartPolicy: Always` seperti di `k8s/api.yaml`).
- **Backup DB otomatis (retensi 7 hari):**
  ```bash
  chmod +x scripts/backup-db.sh
  # Contoh cron harian pukul 02.00 WIB:
  # 0 2 * * * DATABASE_URL="postgresql://kenstein@localhost:5432/siamu_db" /path/to/siamu-backend/scripts/backup-db.sh
  ```

---

## 4. Guard Biaya & Mode Demo Deterministik

| Env Var | Fungsi | Nilai Aman Produksi/Demo |
|---|---|---|
| `DEMO_MODE` | Replay respons LLM deterministik & tandai `simulasi: true` | `true` saat rekaman demo; `false` di live interaktif |
| `AGENT_KILL_SWITCH` | Matikan seluruh panggilan LLM & paksa fallback deterministik | `false` (`true` saat kuota habis/darurat) |
| `AGENT_MAX_TOKENS_PER_RUN` | Batas maksimum token per eksekusi agen | `15000` |
| `AGENT_RATE_LIMIT_PER_HOUR` | Batas laju `POST /agent/run` & `POST /evaluasi` per warung | `20` |

---

## 5. Rencana Cadangan (Bila Listrik / Vostro Padam)

1. **Database:** Provision PostgreSQL gratis di **Neon** atau **Supabase**, restore snapshot terbaru dari `backups/postgres/siamu_db_*.sql.gz` (atau jalankan `bunx prisma migrate deploy --config prisma7.config.ts && bun run db:seed:demo`).
2. **Backend API:** Deploy image Docker repo (`Dockerfile`) ke **Render** / **Railway** / **Fly.io** dengan env `DATABASE_URL`, `JWT_SECRET`, `CORS_ORIGIN`, dan `DEMO_MODE`.
3. **Frontend:** Update `VITE_API_BASE_URL` pada Vercel menuju URL backend cadangan.
