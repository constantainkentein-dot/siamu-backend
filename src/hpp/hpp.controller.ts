import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { RequireIdempotency } from '../common/decorators/idempotent.decorator.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import {
  ApiIdempotencyHeader,
  ApiZodBody,
} from '../common/swagger/swagger.util.js';
import { type HitungHppDto, hitungHppSchema } from './hpp.schemas.js';
import { HppService } from './hpp.service.js';

@ApiTags('HPP')
@ApiBearerAuth('JWT-auth')
@Controller('hpp')
export class HppController {
  constructor(private readonly hppService: HppService) {}

  @RequireIdempotency()
  @Post('hitung')
  @ApiOperation({
    summary: 'Hitung HPP, margin, dan harga jual usulan secara deterministik',
  })
  @ApiIdempotencyHeader()
  @ApiZodBody(hitungHppSchema)
  @ApiResponse({ status: 201, description: 'Hasil perhitungan HPP & margin per menu' })
  hitung(
    @Body(new ZodValidationPipe(hitungHppSchema))
    dto: HitungHppDto,
  ) {
    return this.hppService.hitung(dto);
  }

  @Get('snapshot')
  @ApiOperation({ summary: 'Riwayat snapshot HPP yang pernah dihitung' })
  @ApiQuery({ name: 'menuId', required: false, format: 'uuid' })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 50 })
  @ApiResponse({ status: 200, description: 'Daftar snapshot HPP' })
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
