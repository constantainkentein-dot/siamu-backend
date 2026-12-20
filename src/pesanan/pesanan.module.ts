import { Module } from '@nestjs/common';
import { StokModule } from '../stok/stok.module.js';
import { PesananController } from './pesanan.controller.js';
import { PesananService } from './pesanan.service.js';

@Module({
  imports: [StokModule],
  controllers: [PesananController],
  providers: [PesananService],
  exports: [PesananService],
})
export class PesananModule {}
