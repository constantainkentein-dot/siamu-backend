import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';
import { RequireIdempotency } from '../common/decorators/idempotent.decorator.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import {
  ApiIdempotencyHeader,
  ApiZodBody,
} from '../common/swagger/swagger.util.js';
import { hitungRestockSchema, RestockService } from './restock.service.js';

@ApiTags('Restock')
@ApiBearerAuth('JWT-auth')
@Controller('restock')
export class RestockController {
  constructor(private readonly restockService: RestockService) {}

  @RequireIdempotency()
  @Post('hitung')
  @ApiOperation({
    summary: 'Hitung kekurangan bahan untuk menu harian dan bandingkan opsi supplier',
  })
  @ApiIdempotencyHeader()
  @ApiZodBody(hitungRestockSchema)
  @ApiResponse({ status: 201, description: 'Daftar kekurangan bahan dan opsi supplier terbaik' })
  hitung(
    @Body(new ZodValidationPipe(hitungRestockSchema))
    dto: z.infer<typeof hitungRestockSchema>,
  ) {
    return this.restockService.hitung(dto);
  }

  @Get(':id/opsi')
  @ApiOperation({ summary: 'Ambil daftar usulan restock & peringkat supplier untuk menuHarianId' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID menu harian' })
  @ApiResponse({ status: 200, description: 'Daftar usulan restock beserta opsi supplier' })
  getOpsi(@Param('id', ParseUUIDPipe) id: string) {
    return this.restockService.getOpsi(id);
  }
}
