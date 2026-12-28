import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AgentModule } from './agent/agent.module.js';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { ApprovalModule } from './approval/approval.module.js';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { CacheInvalidationInterceptor } from './common/cache/cache-invalidation.interceptor.js';
import { ReadCacheModule } from './common/cache/read-cache.module.js';
import { IdempotencyInterceptor } from './common/interceptors/idempotency.interceptor.js';
import { DashboardModule } from './dashboard/dashboard.module.js';
import { DemoModule } from './demo/demo.module.js';
import { EvaluasiModule } from './evaluasi/evaluasi.module.js';
import { HargaModule } from './harga/harga.module.js';
import { HppModule } from './hpp/hpp.module.js';
import { KontenModule } from './konten/konten.module.js';
import { KuesionerModule } from './kuesioner/kuesioner.module.js';
import { MasterDataModule } from './master-data/master-data.module.js';
import { MenuHarianModule } from './menu-harian/menu-harian.module.js';
import { PengaturanModule } from './pengaturan/pengaturan.module.js';
import { PesananModule } from './pesanan/pesanan.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { RestockModule } from './restock/restock.module.js';
import { StokModule } from './stok/stok.module.js';
import { StorageModule } from './storage/storage.module.js';

@Module({
  imports: [
    PrismaModule,
    ReadCacheModule,
    StorageModule,
    PengaturanModule,
    AuditModule,
    AuthModule,
    ApprovalModule,
    DashboardModule,
    MasterDataModule,
    StokModule,
    HppModule,
    MenuHarianModule,
    RestockModule,
    PesananModule,
    HargaModule,
    KontenModule,
    KuesionerModule,
    EvaluasiModule,
    AgentModule,
    DemoModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_INTERCEPTOR,
      useClass: IdempotencyInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: CacheInvalidationInterceptor,
    },
  ],
})
export class AppModule {}
