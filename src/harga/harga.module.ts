import { Module } from '@nestjs/common';
import { HppModule } from '../hpp/hpp.module.js';
import { HargaController } from './harga.controller.js';
import { HargaService } from './harga.service.js';

@Module({
  imports: [HppModule],
  controllers: [HargaController],
  providers: [HargaService],
  exports: [HargaService],
})
export class HargaModule {}
