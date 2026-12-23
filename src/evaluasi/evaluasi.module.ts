import { Module } from '@nestjs/common';
import { HppModule } from '../hpp/hpp.module.js';
import { EvaluasiController } from './evaluasi.controller.js';
import { EvaluasiService } from './evaluasi.service.js';

@Module({
  imports: [HppModule],
  controllers: [EvaluasiController],
  providers: [EvaluasiService],
  exports: [EvaluasiService],
})
export class EvaluasiModule {}
