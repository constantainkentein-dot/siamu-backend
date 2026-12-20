import { Module } from '@nestjs/common';
import { HppController } from './hpp.controller.js';
import { HppService } from './hpp.service.js';

@Module({
  controllers: [HppController],
  providers: [HppService],
  exports: [HppService],
})
export class HppModule {}
