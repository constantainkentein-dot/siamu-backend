import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import { HttpExceptionFilter } from './common/filters/http-exception.filter.js';
import { swaggerAuthMiddleware } from './docs/swagger-auth.middleware.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.set('trust proxy', 1);

  app.setGlobalPrefix('api/v1', { exclude: ['/'] });

  const corsOrigins = (
    process.env.CORS_ORIGIN ??
    'https://siamu.yushaanet.web.id,http://localhost:5173'
  )
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  app.enableCors({
    origin: corsOrigins,
    credentials: true,
    allowedHeaders: [
      'Authorization',
      'Content-Type',
      'Last-Event-ID',
      'Idempotency-Key',
      'If-Match',
    ],
    exposedHeaders: ['ETag', 'X-Request-Id'],
  });

  app.useGlobalFilters(new HttpExceptionFilter());

  app.use(['/docs', '/docs/login', '/docs-json', '/docs-yaml'], swaggerAuthMiddleware);

  const swaggerConfig = new DocumentBuilder()
    .setTitle('SIAMU / DapurBijak API')
    .setDescription(
      [
        'REST API untuk Agen Menu dan Stok Warung Makan (Stok FEFO, HPP & Margin, Menu Harian, Restock, Pesanan, Audit Log, Dashboard, dan HITL Approval).',
        '',
        '**Catatan Integrasi Frontend:**',
        '- Gunakan tombol **Authorize** (`JWT-auth`) dengan `accessToken` dari `POST /api/v1/auth/login` atau `POST /api/v1/auth/register`.',
        '- Endpoint yang ditandai `Idempotency-Key` wajib mengirimkan header unik (mis. `crypto.randomUUID()`).',
        '- Endpoint `PATCH` dengan `If-Match` wajib mengirimkan `version` terbaru dari entity.',
      ].join('\n'),
    )
    .setVersion('1.0.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Masukkan accessToken dari POST /api/v1/auth/login',
      },
      'JWT-auth',
    )
    .addTag('Health', 'Status server')
    .addTag('Auth', 'Autentikasi JWT, refresh token, dan manajemen pengguna')
    .addTag('Dashboard', 'Ringkasan dashboard warung (FEFO, limbah, approval, pesanan)')
    .addTag('Pengaturan', 'Konfigurasi parameter warung (margin target, ambang FEFO, pembulatan)')
    .addTag('Master Data', 'Master bahan, alias, konversi satuan, menu, resep, dan supplier')
    .addTag('Stok & Impor', 'Impor stok (manual/CSV/foto nota), batch FEFO, mutasi, dan limbah')
    .addTag('HPP', 'Perhitungan HPP deterministik dan riwayat snapshot')
    .addTag('Menu Harian', 'Saran menu berbasis FEFO, draf menu harian, dan realisasi penjualan')
    .addTag('Restock', 'Perhitungan kebutuhan belanja dan perbandingan harga supplier')
    .addTag('Pesanan', 'Draf pesanan supplier (PO), pengajuan approval, pengiriman, dan penerimaan')
    .addTag('Harga Jual', 'Usulan perubahan harga jual dan penerapan pasca-approval')
    .addTag('Konten Menu', 'Draf teks promosi WhatsApp/Story dan validasi angka/klaim')
    .addTag('Approval Center', 'Human-in-the-loop (HITL) untuk menyetujui, menolak, atau merevisi aksi R2')
    .addTag('Audit', 'Log audit append-only berantai hash SHA-256')
    .addTag('Evaluasi Harian', 'Evaluasi harian adaptif, SSE stream, dan saran penyesuaian (SRS-02)')
    .addTag('Kuesioner', 'Sesi kuesioner dinamis dan konfirmasi pra-produksi')
    .addTag('Agent AI (Mastra)', 'Orkestrasi agen perencana menu, jejak tool call, ekstraksi nota, dan eksekutor R2')
    .addTag('Demo', 'Reset cepat data sintetis akun demo warung untuk uji coba & penjurian')
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('docs', app, document, {
    swaggerOptions: {
      persistAuthorization: true,
      tagsSorter: 'alpha',
    },
  });

  const port = process.env.PORT ?? 3000;
  await app.listen(port);
}
await bootstrap();
