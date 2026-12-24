# syntax=docker/dockerfile:1

# ---------- build ----------
FROM oven/bun:1 AS build
WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY . .

# URL dummy: Prisma 7 cuma butuh env ini ada saat generate, tidak konek ke DB
RUN DATABASE_URL=postgresql://x:x@localhost:5432/x \
    bunx --bun prisma generate --config prisma7.config.ts
RUN bun --bun run build

# File non-TS dari client Prisma (mis. .wasm / .mjs) tidak ikut dikompilasi tsc,
# jadi disalin manual ke lokasi yang sama di dist.
RUN set -e; \
    if [ -d dist/src ]; then OUT=dist/src/generated; else OUT=dist/generated; fi; \
    mkdir -p "$OUT"; \
    cd src/generated && find . -type f ! -name '*.ts' -exec cp --parents {} "/app/$OUT/" \;

# ---------- runtime ----------
FROM oven/bun:1-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production

# openssl dibutuhkan engine Prisma
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

# Bun tidak menjalankan postinstall dependency, jadi engine Prisma (untuk
# `migrate deploy`) di-download sekarang supaya ikut tersimpan di image.
RUN bunx --bun prisma --version

COPY --from=build /app/dist ./dist
COPY prisma ./prisma
COPY prisma7.config.ts ./

RUN mkdir -p /app/uploads && chown -R bun:bun /app/uploads

USER bun
EXPOSE 3000

# Entrypoint: dist/main.js atau dist/src/main.js (tergantung rootDir tsconfig).
# Kalau sudah pasti, ganti jadi: CMD ["bun", "dist/main.js"]
CMD ["sh", "-c", "if [ -f dist/main.js ]; then exec bun dist/main.js; else exec bun dist/src/main.js; fi"]
