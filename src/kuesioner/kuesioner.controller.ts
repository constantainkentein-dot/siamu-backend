import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../auth/types/auth.types.js';
import { RequireIdempotency } from '../common/decorators/idempotent.decorator.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { ApiIdempotencyHeader, ApiZodBody } from '../common/swagger/swagger.util.js';
import { PeranPengguna } from '../generated/prisma/enums.js';
import { type JawabSesiDto, jawabSesiSchema } from './kuesioner.schemas.js';
import { KuesionerService } from './kuesioner.service.js';

@ApiTags('Kuesioner')
@ApiBearerAuth('JWT-auth')
@Controller('kuesioner')
export class KuesionerController {
  constructor(private readonly kuesionerService: KuesionerService) {}

  @Get('sesi/:sesiId')
  @ApiOperation({ summary: 'Ambil detail sesi kuesioner (terfilter sesuai peran)' })
  @ApiParam({ name: 'sesiId', format: 'uuid' })
  @ApiResponse({ status: 200, description: 'Detail sesi kuesioner' })
  getSession(
    @Param('sesiId', ParseUUIDPipe) sesiId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.kuesionerService.getSession(sesiId, user.peran);
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.staf)
  @Patch('sesi/:sesiId/draf')
  @ApiOperation({ summary: 'Simpan draf jawaban sementara pada sesi kuesioner' })
  @ApiParam({ name: 'sesiId', format: 'uuid' })
  @ApiZodBody(jawabSesiSchema)
  @ApiResponse({ status: 200, description: 'Draf jawaban tersimpan' })
  saveDraft(
    @Param('sesiId', ParseUUIDPipe) sesiId: string,
    @Body(new ZodValidationPipe(jawabSesiSchema)) dto: JawabSesiDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.kuesionerService.saveDraft(sesiId, dto, user.peran);
  }

  @Roles(PeranPengguna.pemilik)
  @RequireIdempotency()
  @Post('sesi/:sesiId/simpan')
  @ApiOperation({
    summary: 'Konfirmasi & simpan jawaban kuesioner pra-produksi ke resep/target porsi (FR-PTN-12)',
  })
  @ApiParam({ name: 'sesiId', format: 'uuid' })
  @ApiIdempotencyHeader()
  @ApiZodBody(jawabSesiSchema)
  @ApiResponse({ status: 201, description: 'Takaran & target porsi tersimpan beserta diff' })
  submitPreProduction(
    @Param('sesiId', ParseUUIDPipe) sesiId: string,
    @Body(new ZodValidationPipe(jawabSesiSchema)) dto: JawabSesiDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.kuesionerService.submitPreProductionAnswers(sesiId, dto, {
      id: user.id,
      role: user.peran,
    });
  }
}
