import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import { HttpExceptionFilter } from './common/filters/http-exception.filter.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  app.setGlobalPrefix('api/v1', {
    exclude: ['/'],
  });

  const corsOrigins = (process.env.CORS_ORIGIN ?? 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim());

  app.enableCors({
    origin: corsOrigins,
    credentials: true,
  });

  app.useGlobalFilters(new HttpExceptionFilter());

  const config = new DocumentBuilder()
    .setTitle('SIAMU / DapurBijak API')
    .setDescription(
      [
        'REST API documentation for SIAMU (DapurBijak).',
        '',
        'Backend API untuk manajemen stok (FEFO), resep, HPP, supplier, perencanaan menu harian, AI Agent (Mastra), dan HITL Approval Center.',
        '',
        '**Catatan Integrasi Frontend:**',
        '- Gunakan tombol **Authorize** (`JWT-auth`) dengan `accessToken` dari `/api/v1/auth/login` atau `/api/v1/auth/register`.',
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
        description: 'Masukkan JWT access token',
      },
      'JWT-auth',
    )
    .addTag('Health', 'Status server')
    .addTag('Auth', 'Autentikasi JWT, refresh token, dan manajemen pengguna')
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
    .addTag('Agent AI (Mastra)', 'Orkestrasi agen perencana menu, jejak tool call, ekstraksi nota, dan eksekutor R2')
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('docs', app, document, {
    swaggerOptions: {
      persistAuthorization: true,
      tagsSorter: 'alpha',
    },
  });

  const port = process.env.PORT ?? 3000;
  await app.listen(port);

  console.log(`🚀 API running: http://localhost:${port}/api/v1`);
  console.log(`📚 Swagger docs: http://localhost:${port}/docs`);
}

await bootstrap();
