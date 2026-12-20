import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { RequireIdempotency } from '../common/decorators/idempotent.decorator.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { hitungHppSchema, HppService } from './hpp.service.js';

@Controller('hpp')
export class HppController {
  constructor(private readonly hppService: HppService) {}

  @RequireIdempotency()
  @Post('hitung')
  hitung(
    @Body(new ZodValidationPipe(hitungHppSchema))
    dto: z.infer<typeof hitungHppSchema>,
  ) {
    return this.hppService.hitung(dto);
  }

  @Get('snapshot')
  getSnapshots(
    @Query('menuId') menuId?: string,
    @Query('limit') limit?: string,
  ) {
    return this.hppService.getSnapshots(
      menuId,
      limit ? Math.min(Number(limit) || 50, 100) : 50,
    );
  }
}
