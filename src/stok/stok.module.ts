import { Module } from '@nestjs/common';
import { StokController } from './stok.controller.js';
import { StokService } from './stok.service.js';

@Module({
  controllers: [StokController],
  providers: [StokService],
  exports: [StokService],
})
export class StokModule {}
