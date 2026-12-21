#!/usr/bin/env bash
# Bikin Secret aplikasi dengan nilai acak. Jalankan sekali di Vostro.
# Catatan: password Postgres terkunci saat volume pertama kali dibuat. Kalau
# Secret dibuat ulang setelah database berjalan, password di DB tidak ikut berubah.
set -euo pipefail

NS=kenstein

if kubectl -n "$NS" get secret siamu-secrets >/dev/null 2>&1; then
  echo "siamu-secrets sudah ada, dilewati (hapus dulu kalau mau dibuat ulang)."
  exit 0
fi

DOCS_PASSWORD="$(openssl rand -base64 18 | tr -d '=+/')"

kubectl -n "$NS" create secret generic siamu-secrets \
  --from-literal=POSTGRES_PASSWORD="$(openssl rand -hex 16)" \
  --from-literal=JWT_SECRET="$(openssl rand -hex 32)" \
  --from-literal=DOCS_USER=siamu \
  --from-literal=DOCS_PASSWORD="$DOCS_PASSWORD"

echo
echo "Login /docs -> user: siamu | password: $DOCS_PASSWORD  (simpan sekarang)"
