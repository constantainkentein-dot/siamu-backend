import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import { HttpExceptionFilter } from './common/filters/http-exception.filter.js';
import { swaggerAuthMiddleware } from './docs/swagger-auth.middleware.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api/v1', { exclude: ['/'] });
  app.useGlobalFilters(new HttpExceptionFilter());

  app.use(['/docs', '/docs/login', '/docs-json', '/docs-yaml'], swaggerAuthMiddleware);

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Siamu Backend API — Menu & Stock Agent')
    .setDescription(
      'REST API untuk Agen Menu dan Stok Warung Makan (Stok FEFO, HPP & Margin, Menu Harian, Restock, Pesanan, dan HITL Approval).',
    )
    .setVersion('1.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Masukkan accessToken dari POST /api/v1/auth/login',
      },
      'JWT-auth',
    )
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('docs', app, document, {
    swaggerOptions: {
      persistAuthorization: true,
    },
  });

  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
