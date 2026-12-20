import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { z } from 'zod';
import { RequireIdempotency } from '../common/decorators/idempotent.decorator.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { hitungRestockSchema, RestockService } from './restock.service.js';

@Controller('restock')
export class RestockController {
  constructor(private readonly restockService: RestockService) {}

  @RequireIdempotency()
  @Post('hitung')
  hitung(
    @Body(new ZodValidationPipe(hitungRestockSchema))
    dto: z.infer<typeof hitungRestockSchema>,
  ) {
    return this.restockService.hitung(dto);
  }

  @Get(':id/opsi')
  getOpsi(@Param('id', ParseUUIDPipe) id: string) {
    return this.restockService.getOpsi(id);
  }
}
